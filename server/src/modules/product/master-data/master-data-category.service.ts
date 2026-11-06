import { Injectable } from '@nestjs/common';
import {
  CATEGORY_MAX_LEVEL,
  CATEGORY_SORT_ORDER_MAX,
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
  toCompareKey,
} from '@butler/api-contracts';
import type {
  CategoryIdDto,
  CategoryNode,
  CategorySaveDto,
  CategorySortDto,
  CategoryUpdateDto,
} from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { logger } from '../../../common/logger';
import { guardDb } from '../../../common/prisma/guard-db.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import {
  categoryDepthOf,
  categoryInSubtreeOf,
  categorySubtreeDepthOf,
  maxSiblingSortOrder,
} from '../../../common/utils/category-descendants.js';
import { applyStatementBudget, businessTxOptions } from '../../../common/db/statement-budget.js';
import { completeIdempotency } from '../../../common/idempotency/idempotency.complete.js';
import { metrics } from '../../../common/metrics/metrics.js';

// 结构写（父子关系）咨询锁键：单库固定值、仅本域使用；新增锁键前先全仓 grep——撞值不报错，只会让两个无关域莫名互相排队。
const CATEGORY_STRUCTURE_LOCK = 83001n;

// 等锁上限 5s（PG lock_timeout）：抢不到锁就让路，不陪跑到事务过期；锁内最坏是 1000 项整组重写（实测 ~250ms），触发即说明有人在长时间占锁而非正常排队。
const CATEGORY_LOCK_WAIT = '5s';

// 同级重名的码与文案只此一份：服务层预检与 P2002 兜底必须同一份，各写一遍就会「预检说一套、并发兜底说另一套」，而那条路径只有并发才走得到。
const CATEGORY_NAME_DUPLICATED = {
  code: ERR.PRODUCT.NAME_DUPLICATED,
  message: '同级下已存在同名分类',
} as const;

// 层级判定所需的行（一次读全）；version 供编辑时的乐观锁判定
type CategoryRow = {
  id: bigint;
  parentId: bigint | null;
  name: string;
  sortOrder: number;
  version: number;
};

// 全表快照容量契约：结构写在锁内一次读全表，行数增长会让每笔结构写的持锁时间一起变长（排队到 5s 即「操作繁忙」）；超 2000 行只告警不拦截（拦了建分类直接不可用），告警判据 = 行数 > 5000 或新建 p95 > 50ms，届时改按需查询（父链 ≤5 跳 + 同级一次）；只报一次。
const CATEGORY_ROWS_WARN = 2_000;
let categoryRowsWarned = false;

// 商品分类：多级树、5 级封顶（5.6）。唯一性三层防线：服务层同父级忽略大小写预检 + DB 精确部分唯一索引（一级全局唯一 / 非一级同父唯一）+ LOWER(name) 部分唯一索引兜并发大小写窗口（B7）；深度与防环由服务层在建档/移动时校验；有子分类不可删（D2）。结构写在事务里先取咨询锁——防环与封顶都是读后写，并发反向移动会落成环；分类编辑是低频操作，串行化代价可忽略。
@Injectable()
export class MasterDataCategoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
  ) {}

  // 平铺返回全量（含 parentId），前端按 parentId 组树；按名过滤会裁掉中间层让整枝消失，故移除 keyword，分类 <100 由前端内存过滤。
  async tree(): Promise<{ list: CategoryNode[] }> {
    const all = await this.prisma.category.findMany({
      // 不取 createdAt/updatedAt：前端只用 id/parentId/name/sortOrder（version 供编辑回传）
      select: { id: true, parentId: true, name: true, sortOrder: true, version: true },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    });
    return { list: all.map((r) => this.toNode(r)) };
  }

  async create(dto: CategorySaveDto, operator: JwtUserPayload, ip: string) {
    const parentId = dto.parentId != null ? BigInt(dto.parentId) : null;
    const node = await guardDb(
      () =>
        this.withStructureLock(async (tx) => {
          const rows = await this.loadRows(tx);
          const parent = parentId != null ? rows.find((r) => r.id === parentId) : undefined;
          if (parentId != null && !parent) {
            throw new BizException(ERR.PRODUCT.CATEGORY_NOT_FOUND, '上级分类不存在');
          }
          // 文案带「上级已在第几级」：只说「最多 5 级」，用户不知道自己差几层、该换位置还是拆分支（与 update 的「将到第 X 级」同口径）
          if (parent) {
            const parentDepth = categoryDepthOf(rows, parent.id);
            if (parentDepth + 1 > CATEGORY_MAX_LEVEL) {
              throw new BizException(
                ERR.PRODUCT.CATEGORY_LEVEL_EXCEEDED,
                `分类最多 ${CATEGORY_MAX_LEVEL} 级，该上级已在第 ${parentDepth} 级，不能再建子级`,
              );
            }
          }
          this.assertSiblingNameAvailable(rows, dto.name, parentId);
          // 排序口径与品牌/单位统一：缺省追加同级末位，显式值允许与同级重号（(parent_id, sort_order) 刻意不建唯一约束——树按 (sortOrder, id) 兜底、下次拖拽整组重写自愈，加约束会把整表拖拽退化成逐行改）；缺省值仍要过 nextSiblingSortOrder 的上界归一，两条路都不许写出契约外序号
          let sortOrder: number;
          let renumbered = 0;
          if (dto.sortOrder != null) {
            sortOrder = dto.sortOrder;
          } else {
            ({ sortOrder, renumbered } = await this.nextSiblingSortOrder(tx, rows, parentId));
          }
          const created = await tx.category.create({
            data: { name: dto.name, parentId, sortOrder },
          });
          // 审计与建档同事务（{tx}）：两步之间被杀不会留「建了但无痕」；也与幂等回填同生共死
          await this.opLog.log(
            {
              userId: BigInt(operator.sub),
              username: operator.username,
              module: LOG_MODULES.PRODUCT,
              action: LOG_ACTIONS.CATEGORY_CREATE,
              targetId: created.id,
              targetDesc: `分类 ${created.name}${parentId != null ? `（上级：${parent?.name ?? ''}）` : '（一级）'}`,
              // 上级记 id 不记名字（改名/删除后就失效，id 才是可复盘的身份）；renumbered 非 0 表示顺带把同级序号整组归一了几行；sortOrder 也记——复盘「这条为什么排在那儿」缺的就是这一格。
              detail: {
                parentId: parentId != null ? Number(parentId) : null,
                parentName: parent?.name ?? null,
                sortOrder: created.sortOrder,
                ...(renumbered > 0 ? { renumbered } : {}),
              },
              ip,
            },
            { tx },
          );
          const node = this.toNode(created);
          await completeIdempotency(tx, node);
          return node;
        }),
      {
        unique: CATEGORY_NAME_DUPLICATED,
        // DB 兜底（B7）：上级被删时 FK Restrict → P2003 翻成 CATEGORY_NOT_FOUND 而不是裸抛 500；应用内 delete 已进同一把结构锁，这层留给直连 SQL 与其他写入口
        fk: { code: ERR.PRODUCT.CATEGORY_NOT_FOUND, message: '上级分类不存在' },
        context: 'categoryCreate',
      },
    );
    return node;
  }

  // 编辑：差量提交（只带真正要改的字段）——name 可缺省；parentId 三态（undefined=不改 / null=移到一级 / 数字=换父）；id 来自 CategoryUpdateSchema。
  async update(dto: CategoryUpdateDto, operator: JwtUserPayload, ip: string) {
    const id = BigInt(dto.id);
    const nameProvided = dto.name !== undefined;
    const parentProvided = dto.parentId !== undefined;
    const node = await guardDb(
      () =>
        this.withStructureLock(async (tx) => {
          const rows = await this.loadRows(tx);
          const before = rows.find((r) => r.id === id);
          if (!before) {
            throw new BizException(ERR.PRODUCT.CATEGORY_NOT_FOUND, '分类不存在或已被删除');
          }
          // parentId 三态：省略 = 不改（不是移到一级）；null = 明确移到一级；数字 = 换父
          const targetParentId = parentProvided
            ? dto.parentId != null
              ? BigInt(dto.parentId)
              : null
            : before.parentId;
          const nameChanged = nameProvided && before.name !== dto.name;
          const parentChanged = targetParentId !== before.parentId;
          // 一项都没真变（重复确认 / 表单没动）：不写库、不写审计、不自增 version；幂等回填照做，让同键重放拿到同一份结果
          if (!nameChanged && !parentChanged) {
            const unchanged = this.toNode(before);
            await completeIdempotency(tx, unchanged);
            return unchanged;
          }
          // 乐观锁（与品牌/单位同口径）：结构写本已被咨询锁串行化，这里比的不是「能否安全写」而是「调用方意图是否基于过时快照」。
          // 放在「无变化短路」之后：内容一个字没变时（重复确认）陈旧令牌不该弹冲突；放在业务校验之前：快照都过期了，拿旧数据推的「超 5 级/成环」也没有说服力。
          if (before.version !== dto.version) {
            metrics.inc('version_conflict_total', { domain: 'category' });
            throw new BizException(
              ERR.PRODUCT.CATEGORY_VERSION_CONFLICT,
              '该分类已被他人修改，请刷新后重试',
              { currentVersion: before.version, expectedVersion: dto.version },
            );
          }
          if (parentChanged && targetParentId != null) {
            const target = rows.find((r) => r.id === targetParentId);
            if (!target) {
              throw new BizException(ERR.PRODUCT.CATEGORY_NOT_FOUND, '上级分类不存在');
            }
            // 防环：目标父级在自己或自己的子孙里（自挂是其中特例）
            if (categoryInSubtreeOf(rows, targetParentId, id)) {
              throw new BizException(
                ERR.PRODUCT.CATEGORY_CYCLE,
                '不能移动到自己或自己的子分类下',
              );
            }
            // 深度：移动后最深链 = 目标父级深度 + 1 + 自身子树深度
            const movedDepth =
              categoryDepthOf(rows, targetParentId) + 1 + categorySubtreeDepthOf(rows, id);
            if (movedDepth > CATEGORY_MAX_LEVEL) {
              throw new BizException(
                ERR.PRODUCT.CATEGORY_LEVEL_EXCEEDED,
                `分类最多 ${CATEGORY_MAX_LEVEL} 级，移动后该分支将到第 ${movedDepth} 级`,
              );
            }
          }
          if (nameChanged) {
            this.assertSiblingNameAvailable(rows, dto.name as string, targetParentId, id);
          }
          // 换父级必须落到新同级末位并走同一个 nextSiblingSortOrder（沿用旧 sortOrder 会与新同级撞号、表现为拖过去却落在中间；只归一新建而换父直接 max+1，换父就成了唯一能写出契约外序号的路径，检测环境逐响应 parse 会当场报漂移）；值在锁内现读现算不依赖调用方快照，不换父级就不写该列
          let sortOrder: number | undefined;
          let renumbered = 0;
          if (parentChanged) {
            ({ sortOrder, renumbered } = await this.nextSiblingSortOrder(tx, rows, targetParentId));
          }
          // 写入用「写+返」（updateManyAndReturn）省一次往返且拿到的必然是本次写的值（回读窗口会记成别人的名字）；where 带 version 是 CAS 兜底，覆盖不经咨询锁的写入口（直连 SQL / 将来的批量导入），空数组即版本又被改了
          const updated = await tx.category.updateManyAndReturn({
            where: { id, version: dto.version },
            data: {
              // 只写真正变化的列：没改的列不进 data，才不会把旧值覆盖到别人刚改的字段上
              ...(nameChanged ? { name: dto.name as string } : {}),
              ...(sortOrder != null ? { sortOrder } : {}),
              ...(parentChanged ? { parentId: targetParentId } : {}),
              version: { increment: 1 },
            },
          });
          const row = updated[0];
          if (!row) {
            // 空数组二义：行已被删（NOT_FOUND）或 version 已被绕过锁的写入口改掉
            const exists = await tx.category.findUnique({
              where: { id },
              select: { id: true, version: true },
            });
            if (!exists) {
              throw new BizException(ERR.PRODUCT.CATEGORY_NOT_FOUND, '分类不存在或已被删除');
            }
            metrics.inc('version_conflict_total', { domain: 'category' });
            throw new BizException(
              ERR.PRODUCT.CATEGORY_VERSION_CONFLICT,
              '该分类已被他人修改，请刷新后重试',
              { currentVersion: exists.version, expectedVersion: dto.version },
            );
          }
          // 审计只记真变维度：只改名才写 nameFrom/To，只移动才写 parentMoved，换父时服务端自选的末位序号与整组归一量也留证
          await this.opLog.log(
            {
              userId: BigInt(operator.sub),
              username: operator.username,
              module: LOG_MODULES.PRODUCT,
              action: LOG_ACTIONS.CATEGORY_UPDATE,
              targetId: row.id,
              targetDesc: `分类 ${row.name}`,
              detail: {
                ...(nameChanged ? { nameFrom: before.name, nameTo: row.name } : {}),
                ...(parentChanged
                  ? {
                      parentMoved: true,
                      parentIdFrom: before.parentId != null ? Number(before.parentId) : null,
                      parentIdTo: targetParentId != null ? Number(targetParentId) : null,
                    }
                  : {}),
                // 换父时服务端自选的同级末位序号也要留证：否则复盘只能看到父子关系变了、看不出落在第几位
                ...(sortOrder != null && sortOrder !== before.sortOrder
                  ? { sortOrderFrom: before.sortOrder, sortOrderTo: sortOrder }
                  : {}),
                ...(renumbered > 0 ? { renumbered } : {}),
              },
              ip,
            },
            { tx },
          );
          const node = this.toNode(row);
          await completeIdempotency(tx, node);
          return node;
        }),
      {
        unique: CATEGORY_NAME_DUPLICATED,
        notFound: { code: ERR.PRODUCT.CATEGORY_NOT_FOUND, message: '分类不存在或已被删除' },
        // DB 兜底（B7）：目标上级被删时 FK Restrict → P2003；应用内 delete 已进同一把结构锁，该窗口在本服务里不存在，这层留给直连 SQL 与其他写入口
        fk: { code: ERR.PRODUCT.CATEGORY_NOT_FOUND, message: '上级分类不存在' },
        context: 'categoryUpdate',
      },
    );
    return node;
  }

  // 同级拖拽排序：ids 为该父级下排序后的全量同级 id，按顺序重写 sortOrder
  async sort(dto: CategorySortDto, operator: JwtUserPayload, ip: string) {
    const ids = dto.ids.map((n) => BigInt(n));
    const expectedParent = dto.parentId == null ? null : BigInt(dto.parentId);
    const sameParent = (p: bigint | null) => (p == null ? expectedParent === null : p === expectedParent);
    // 校验与写入同一事务，且与新建/改名/删除共用同一把结构锁：此前只有事务没有锁，新建在锁内算同级 max+1、排序在锁外重写位次，两边基于不同账面各自算 → 同级重号（拖过去落在中间），并发新建还会让齐全性校验莫名失败；分类是低频字典，排序多等几十毫秒换「拖一次就一定生效」
    const result = await guardDb(
      () =>
        this.withStructureLock(async (tx) => {
          // name 一起读：审计要回存"这 N 项各是谁"——行删掉之后只凭 id 还原不出名字（坑 134）
          const rows = await tx.category.findMany({
            where: { id: { in: ids } },
            select: { id: true, parentId: true, name: true },
          });
          // 二级排序额外取一次上级名（一级没有上级，不查）
          const parent =
            expectedParent == null
              ? null
              : await tx.category.findUnique({
                  where: { id: expectedParent },
                  select: { name: true },
                });
          // 齐全性两问：① 提交的 id 全部存在且同父级；② 数量与该父级下实际同级数相等（少发一个 = 前端视图过期，未列出的行会与列表项并列 sortOrder）
          const total = await tx.category.count({ where: { parentId: expectedParent } });
          // 三种原因分开报（P3-4）：混入异父 id 是调用方拼错、缺行或多行是视图过期、行被并发删除由下方 P2025 兜；一律复用 CATEGORY_NOT_FOUND 会把「视图过期」在日志里计成「分类不存在」
          if (rows.some((r) => !sameParent(r.parentId))) {
            throw new BizException(
              ERR.PRODUCT.CATEGORY_STRUCTURE_CHANGED,
              '排序列表包含其他上级的分类，请刷新后重试',
            );
          }
          if (rows.length !== ids.length || total !== ids.length) {
            throw new BizException(
              ERR.PRODUCT.CATEGORY_STRUCTURE_CHANGED,
              '分类结构已变化，请刷新后重试',
            );
          }
          const nameById = new Map(rows.map((r) => [r.id, r.name]));
          // 整组重写走 writeSortOrders：单条语句只写 sort_order、不动 version，与新建的整组归一同一套写法；父级一并下传，谓词里再校一次「这行还在这组」，越组写入会变成少写 → 下面断言回滚
          const affected = await this.writeSortOrders(tx, expectedParent, ids);
          // 齐全性已在锁内校验过，理论上必然全中；留这条断言是因为「影响行数 < 提交数」只可能来自绕过结构锁直改表，此时宁可整单回滚也不要写进半套序号
          if (affected !== ids.length) {
            throw new BizException(
              ERR.PRODUCT.CATEGORY_STRUCTURE_CHANGED,
              '分类结构已变化，请刷新后重试',
            );
          }
          const items = ids.map((id) => ({ id: Number(id), name: nameById.get(id) ?? '' }));
          // 排序与审计同事务：排序本身是整组重写、天然幂等（豁免幂等键），但「重排了却没记谁排的」同样不可接受
          await this.opLog.log(
            {
              userId: BigInt(operator.sub),
              username: operator.username,
              module: LOG_MODULES.PRODUCT,
              action: LOG_ACTIONS.CATEGORY_SORT,
              // 一级排序没有目标父级，记为 null（原用 0n 顶替，与真实 id 域混在一起）
              targetId: expectedParent,
              // 二级排序必须能看出"排的是哪一组"：只有"N 项"的话，读日志得先反查 parentId 才知道
              targetDesc:
                parent?.name == null
                  ? `一级分类排序（${ids.length} 项）`
                  : `分类排序（${parent.name}，${ids.length} 项）`,
              // items 保顺序、保名字：行删掉后只凭 id 无法复盘操作对象（坑 134）；不再另存 ids——顺序已由 items 表达
              detail: { parentId: dto.parentId, parentName: parent?.name ?? null, items },
              ip,
            },
            { tx },
          );
          return { success: true as const };
        }),
      {
        // 事务内撞 P2025（分类被并发删除）→ 整体回滚，在此统一翻译成"刷新后重试"
        notFound: {
          code: ERR.PRODUCT.CATEGORY_STRUCTURE_CHANGED,
          message: '分类结构已变化，请刷新后重试',
        },
        context: 'categorySort',
      },
    );
    return result;
  }

  // 删除 ① 进结构锁：原先三次检查全在锁外、删除单独一句，并发建子分类时删父级撞 FK 会被翻成「有商品挂上了该分类」而与真实原因（子分类）错位；进锁后建/移/删全部排队，子分类判定确定，FK 只剩「商品并发引用」一种来源，下面那句文案才成立。② version 令牌必填：用户删的是他正在看的那一行，期间被改名/移动应拒掉让他刷新；做成可选时「不带版本」就是关掉防护，而唯一调用方（UI 删除按钮）本来就带。③ 审计与删除同事务：operation_logs 走 {tx}，进程在两步之间被杀不会留下「删了但无痕」
  async delete(dto: CategoryIdDto, operator: JwtUserPayload, ip: string) {
    const categoryId = BigInt(dto.id);
    await guardDb(
      () =>
        this.withStructureLock(async (tx) => {
          // 锁内先读一次：名字/上级给审计用（行删了就再也查不到，坑 134），版本给「看到即删」判定，顺便判存在性。
          // 不存在报 NOT_FOUND 而不是幂等成功（2026-11-04 商品域审查 F3）：api.md 规定单删不存在即 NOT_FOUND，
          // 品牌/单位/商品删除都是这个口径（2026-11-04 起品牌不再有幂等例外）；吞成 success 会让用户以为删掉了别人刚恢复的分类
          const before = await tx.category.findUnique({
            where: { id: categoryId },
            select: {
              name: true,
              parentId: true,
              version: true,
              parent: { select: { name: true } },
            },
          });
          if (!before) {
            throw new BizException(ERR.PRODUCT.CATEGORY_NOT_FOUND, '分类不存在或已被删除');
          }

          // 版本先于子级/引用（与品牌/单位删除同序）：两条同时成立先说「你看到的这条已经变了」，此时该刷新看当下状态而不是跑去改一堆商品；version 必填与编辑对齐（「不带版本就当没冲突」等于把防护交给调用方自觉）；这里只比对、不写 CAS WHERE——分类结构写全部序列化在同一把锁内，「比版本 → 删除」之间没有窗口
          if (before.version !== dto.version) {
            metrics.inc('version_conflict_total', { domain: 'category' });
            throw new BizException(
              ERR.PRODUCT.CATEGORY_VERSION_CONFLICT,
              '该分类已被他人修改，请刷新后重试',
              { currentVersion: before.version, expectedVersion: dto.version },
            );
          }

          // 规则 D2：有子分类不可删（先清子类），数量进文案——用户要知道是一个还是十个，否则只能自己展开树去数（这个 count 本来就要打，读到的数别白读）
          const childCount = await tx.category.count({ where: { parentId: categoryId } });
          if (childCount > 0) {
            throw new BizException(
              ERR.PRODUCT.CATEGORY_HAS_CHILDREN,
              `该分类下存在 ${childCount} 个子分类，请先删除子分类`,
            );
          }
          // 被商品引用不可删（DB 外键 RESTRICT 兜底）：快路径只判有无引用（命中即停），不数具体几个（2026-11-05 起引用数不再进文案）；文案告诉用户去哪看——商品列表默认勾着「隐藏停用商品」，引用方全是停用商品时按分类筛过去会是空表
          const referenced = await tx.product.findFirst({
            where: { categoryId },
            select: { id: true },
          });
          if (referenced) {
            throw new BizException(
              ERR.PRODUCT.IN_USE,
              '该分类已被商品引用，无法删除（可在商品列表按分类筛选查看，停用商品需先取消勾选「隐藏停用商品」）',
            );
          }
          // deleteMany 而非 delete：行已不在时 count=0（不抛 P2025），下面按 NOT_FOUND 拒掉
          const result = await tx.category.deleteMany({ where: { id: categoryId } });
          // 结构锁内已确认存在 → count 应为 1；留防御分支：真落空只能来自绕过本锁的写入口，
          // 不能吞成 success（那会让调用方以为删掉了，实际没有）
          if (result.count === 0) {
            throw new BizException(ERR.PRODUCT.CATEGORY_NOT_FOUND, '分类不存在或已被删除');
          }

          await this.opLog.log(
            {
              userId: BigInt(operator.sub),
              username: operator.username,
              module: LOG_MODULES.PRODUCT,
              action: LOG_ACTIONS.CATEGORY_DELETE,
              targetId: categoryId,
              targetDesc: `分类 ${before.name}${before.parent?.name == null ? '（一级）' : `（上级：${before.parent.name}）`}`,
              // 同级唯一意味着不同父级可以同名：没有上级 id/名字，两条同名删除记录分不开
              detail: {
                parentId: before.parentId == null ? null : Number(before.parentId),
                parentName: before.parent?.name ?? null,
              },
              ip,
            },
            { tx },
          );
          await completeIdempotency(tx, { success: true });
          return { success: true as const };
        }),
      {
        // 锁内已排除子分类，FK 只剩"商品并发引用"（商品创建/改分类不走这把锁）
        fk: {
          code: ERR.PRODUCT.IN_USE,
          message: '删除瞬间有商品挂上了该分类，本次未删除，请刷新后重试',
        },
        context: 'categoryDelete',
      },
    );
    return { success: true as const };
  }

  // 结构写串行化：事务级咨询锁在 commit/rollback 自动释放。三条约束——① 只许最外层调用（回调里再调带锁方法会自锁，撑到 P2028 才炸；要复用就把 tx 传进 helper）；② 锁键全局唯一，新增前全仓 grep；③ 每个等锁事务占一条池连接（DB_POOL_MAX 默认 10），并发高时先倒下的是别的接口（P2024）。事务预算 10s 含排队等锁，超时不打断正在等锁的语句（真库实测锁被占 13s 时 13.2s 才失败），硬墙钟由 lock_timeout 5s 提供（55P03）。
  private async withStructureLock<T>(
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    // 事务参数统一从业务预算取（与品牌/单位同源），但这里有个顺序约束：结构写要等咨询锁，
    // timeout 必须严格大于 lock_timeout(5s)，否则事务先过期会把 55P03 变成 P2028——用户看到的
    // 还是同一句「稍后再试」，而日志和 probe:category-lock 失去可区分性。故取 max(预算, 10s)。
    const budget = businessTxOptions();
    return this.prisma.$transaction(
      async (tx) => {
        await applyStatementBudget(tx);
        // 等锁上限 5s：set_config 第三参 true = 只对本事务生效，提交/回滚即失效，不污染连接池复用的连接；没有它抢不到锁要陪跑到事务 timeout（实测 13.2s），期间每条请求占一条池连接（共 10 条）会扩散成其他接口取不到连接。注意本事务内唯一长时间等锁的就是下面这把咨询锁，将来若加等行锁的语句，5s 会连行锁一起打断。
        await tx.$executeRaw`SELECT set_config('lock_timeout', ${CATEGORY_LOCK_WAIT}, true)`;
        // 必须用 $executeRaw：pg_advisory_xact_lock 返回 void 列，$queryRaw 会去反序列化并抛 P2010，而 P2010 被 guardDb 当并发写冲突翻成「数据正被其他操作修改」，于是每次建档/改名都假报冲突
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${CATEGORY_STRUCTURE_LOCK})`;
        return fn(tx);
      },
      {
        maxWait: Math.max(3_000, budget.maxWait),
        timeout: Math.max(10_000, budget.timeout),
      },
    );
  }

  // 层级判定所需的全部行一次读全，深度/环/同级名/末位序号都在内存算；**必须一次性读**（逐层 findUnique 一次移动要 6~11 次往返，这里 1 次），且读在锁内 = check-then-act 拿到串行化后的快照；回归锁：service.test.ts 断言每次结构写 category.findMany 恰好 1 次
  private async loadRows(tx: Prisma.TransactionClient): Promise<CategoryRow[]> {
    const rows = await tx.category.findMany({
      select: { id: true, parentId: true, name: true, sortOrder: true, version: true },
    });
    // 容量契约告警（见 CATEGORY_ROWS_WARN）：只报一次，且不进日志上下文以外的地方
    if (rows.length > CATEGORY_ROWS_WARN && !categoryRowsWarned) {
      categoryRowsWarned = true;
      logger.warn('分类全表快照超过容量契约，结构写持锁时间会随行数增长', {
        rows: rows.length,
        threshold: CATEGORY_ROWS_WARN,
      });
    }
    return rows;
  }

  // 同级末位序号：新建（缺省追加）与换父（落新同级末位）共用；序号顶到契约上界时先把同级整组归一再落 n+1（此前只有新建做，换父直接 max+1 就写出契约外序号）；不变式是归一后序号 = 兄弟数 + 1，只有同级 ≥ CATEGORY_SORT_ORDER_MAX 才可能越界，把上界调小时要先决定「同级数超过新上界的组怎么办」
  private async nextSiblingSortOrder(
    tx: Prisma.TransactionClient,
    rows: readonly CategoryRow[],
    parentId: bigint | null,
  ): Promise<{ sortOrder: number; renumbered: number }> {
    const next = (maxSiblingSortOrder(rows, parentId) ?? 0) + 1;
    if (next <= CATEGORY_SORT_ORDER_MAX) return { sortOrder: next, renumbered: 0 };
    const siblings = rows
      .filter((r) => r.parentId === parentId)
      .sort((a, b) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : 1));
    const affected = await this.writeSortOrders(
      tx,
      parentId,
      siblings.map((r) => r.id),
    );
    if (affected !== siblings.length) {
      throw new BizException(ERR.PRODUCT.CATEGORY_STRUCTURE_CHANGED, '分类结构已变化，请刷新后重试');
    }
    return { sortOrder: siblings.length + 1, renumbered: siblings.length };
  }

  // 把一批同级 sortOrder 整组重写成 1..n（单条 UPDATE ... FROM (VALUES ...)）：逐行 update 是 N 次往返（1000 项 1.6s 且全程握着结构锁），单条成本与行数无关（2000 行 121ms）；只写 sort_order、不动 version（位置是组内相对顺序不是单行属性，行级令牌只会误报）、也不写 parentId；谓词带 parentId 不是冗余——只按 id 匹配时越组直改会让另一组被覆盖成重号而 affected 仍相等、断言不报，带上父级则变成少写 → 整单回滚；重复 id 由 affected < ids.length 兜住
  private async writeSortOrders(
    tx: Prisma.TransactionClient,
    parentId: bigint | null,
    ids: bigint[],
  ): Promise<number> {
    // 空数组是硬前提：Prisma.join([]) 直接抛 TypeError 落成 500；两个调用方现在都不可能传空（sort 的 ids 有 min(1)、归一分支能进来就说明已有兄弟），这里兜的是契约被绕过和将来的第三个调用方
    if (ids.length === 0) {
      throw new BizException(
        ERR.PRODUCT.CATEGORY_STRUCTURE_CHANGED,
        '排序列表不能为空，请刷新后重试',
      );
    }
    const values = Prisma.join(ids.map((id, i) => Prisma.sql`(${id}::bigint, ${i + 1}::int)`));
    return tx.$executeRaw(
      Prisma.sql`UPDATE "categories" AS c SET "sort_order" = v.ord FROM (VALUES ${values}) AS v(id, ord) WHERE c."id" = v.id AND c."parent_id" IS NOT DISTINCT FROM ${parentId}::bigint`,
    );
  }

  // 同级重名预检是**提示层**不是防重保证：真正防重是 (parent_id, lower(name)) 唯一索引（一级用 name 上的 partial unique），并发窗口由它兜、撞了由 guardDb 翻成同码同文案；留它是因为 rows 是锁内本来就要读的全表快照，一次内存比对零额外 SQL、文案更早到位，可删前提是存量名已归一 + 所有写入口都过 requiredTextField；归一用 toCompareKey（与 PG lower() 在土耳其 İ 等码点上不完全等价，预检放过而 DB 拒时兜底给同一句文案）；parentId 为目标父级（null = 一级查全域），excludeId 供编辑排除自身（只改大小写/零宽的改名归一后与自己相同）
  private assertSiblingNameAvailable(
    rows: readonly CategoryRow[],
    name: string,
    parentId: bigint | null,
    excludeId?: bigint,
  ): void {
    const key = toCompareKey(name);
    const dup = rows.some(
      (r) =>
        r.parentId === parentId &&
        r.id !== excludeId &&
        toCompareKey(r.name) === key,
    );
    if (dup) {
      throw new BizException(CATEGORY_NAME_DUPLICATED.code, CATEGORY_NAME_DUPLICATED.message);
    }
  }

  private toNode(r: CategoryRow): CategoryNode {
    return {
      id: Number(r.id),
      parentId: r.parentId != null ? Number(r.parentId) : null,
      name: r.name,
      sortOrder: r.sortOrder,
      version: r.version,
    };
  }
}
