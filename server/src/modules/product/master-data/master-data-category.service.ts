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

// 结构写（父子关系）串行化用的咨询锁键：单库内固定值，仅本域使用；改动等于换锁。
// 全库唯一编号（见 withStructureLock 约束 2）：新增锁键前先全仓 grep，撞值不报错，
// 只会让两个互不相关的域莫名互相排队。
const CATEGORY_STRUCTURE_LOCK = 83001n;

// 结构锁的等锁上限（PG lock_timeout 值）：抢不到锁 5s 就让路，不陪跑到事务过期。
// 取值依据：锁内最坏工作量是 1000 项的整组重写（实测 ~250ms），真实排队通常 <1s；
// 5s 只在"真有人在长时间占锁"时才触发，触发即说明系统有异常而不是正常排队。
const CATEGORY_LOCK_WAIT = '5s';

// 同级重名的码与文案只此一份：预检（内存比对）与 DB 唯一索引兜底（P2002 翻译）必须同一份。
// 两处各写一遍时，改文案漏一处就出现"预检说一套、并发兜底说另一套"——而那条路径只有并发
// 才走得到，单测与 GUI 手点都发现不了（2026-11-01 分类审查）。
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

// 全表快照的容量契约（2026-10-30）：结构写（新建/编辑）在**结构锁内**一次读全表，
// 深度/防环/同级重名/末位序号全在内存算——这条设计只在"行数少"时成立，而且它被锁
// 串行化，所以行数增长不是"读慢一点"，是**每一笔结构写的持锁时间一起变长**，排队到
// 5s 就让用户看到「操作繁忙」。当前生产 3 行、按"每店铺几百个分类"估完全够用。
// 超阈值只告警不拦截（拦了会让建分类直接不可用，比慢更糟），告警是"该重新设计"的信号：
// 判断口径 = 行数 > 5000 或 新建 p95 > 50ms → 改成按需查询（父链 ≤5 跳 + 同级一次）。
// 只报一次：它是容量信号不是故障，每次写都刷一行反而会把真故障淹掉。
const CATEGORY_ROWS_WARN = 2_000;
let categoryRowsWarned = false;

/**
 * 商品分类：多级树、5 级封顶（REQUIREMENTS 5.6）。
 * 唯一性三层防线（与品牌/单位口径对齐）：服务层同父级忽略大小写预检（"PC"/"pc" 视为重名）
 * + DB 精确部分唯一索引（一级名全局唯一 / 非一级名同父唯一）
 * + LOWER(name) 函数部分唯一索引兜并发大小写变体窗口（规则 B7）。
 * 深度封顶与防环由服务层在建档/移动时强校验；删除保护：有子分类不可删（D2）。
 *
 * 2026-10-30 结构调整（一次实测：移动一个分类最多 19 次往返 → 3 次）：
 * - 层级判定所需的全量 (id, parentId, name, sortOrder) 一次读出，遍历交给
 *   common/utils/category-descendants 的纯函数（原来 depthOf/subtreeDepthOf/环上溯
 *   三套逐层循环，各自把 CATEGORY_MAX_LEVEL 当循环上限）；
 * - 结构写（父子关系变更）在事务里先取一把咨询锁：防环与深度封顶都是"读后写"判定，
 *   并发反向移动（A→B 与 B→A 同时提交）两边都能通过校验、落库即成环，
 *   前端组树递归就栈溢出白屏。分类编辑是管理员低频操作，串行化的代价可忽略。
 */
@Injectable()
export class MasterDataCategoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
  ) {}

  // 平铺返回全量（含 parentId），前端按 parentId 组树。
  // 2026-10-30 移除 keyword：按名过滤会把中间层裁掉（父级不在结果集 → 前端组树时整枝消失），
  // "平铺返回 + 前端组树"与"服务端按名过滤"互斥；分类 <100，面板搜索走前端内存过滤。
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
    const { row, parentName, renumbered } = await guardDb(
      () =>
        this.withStructureLock(async (tx) => {
          const rows = await this.loadRows(tx);
          const parent = parentId != null ? rows.find((r) => r.id === parentId) : undefined;
          if (parentId != null && !parent) {
            throw new BizException(ERR.PRODUCT.CATEGORY_NOT_FOUND, '上级分类不存在');
          }
          // 文案带"上级已在第几级"：只说"最多 5 级"，用户不知道自己差几层，
          // 也不知道该换位置还是该拆分支（与 update 的"将到第 X 级"同口径）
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
          // 排序口径与品牌/单位统一：缺省追加同级末位（同级 max+1），不打扰已排好的顺序。
          // 显式值允许与同级重号（(parent_id, sort_order) 刻意不建唯一约束）：树按
          // (sortOrder, id) 兜底排序，下次拖拽会重写全量序号自愈；约束会把整表拖拽退化成逐行改。
          // 缺省值仍要过一遍上界：与换父共用 nextSiblingSortOrder（见那里），两条路都不许
          // 写出契约外的序号。显式值原样收下（契约已收到上界内）。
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
          return { row: created, parentName: parent?.name ?? null, renumbered };
        }),
      {
        unique: CATEGORY_NAME_DUPLICATED,
        // DB 兜底（B7）：上级被删时 FK Restrict → P2003，不裸抛 500。应用内 delete 已进同一把
        // 结构锁，所以"校验后被删"这个窗口在本服务里不存在；这层留给直连 SQL 与其他写入口。
        fk: { code: ERR.PRODUCT.CATEGORY_NOT_FOUND, message: '上级分类不存在' },
        context: 'categoryCreate',
      },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.CATEGORY_CREATE,
      targetId: row.id,
      targetDesc: `分类 ${row.name}${parentId != null ? `（上级：${parentName}）` : '（一级）'}`,
      // 上级名字会随改名/删除失效，id 才是可复盘的身份（与 update 记 parentIdFrom/To 同口径）。
      // renumbered：本条建档顺带把同级序号整组归一了几行（0 = 没发生）——出现非 0 说明
      // 库里曾有顶到契约上界的序号，排障时会问"为什么这些兄弟的序号一起变了"。
      // sortOrder 也记（2026-11-01）：同一次编辑会记 sortOrderFrom/To，新建却只记父级——
      // 复盘"这条为什么排在那儿"时缺的就是这一格。
      detail: {
        parentId: parentId != null ? Number(parentId) : null,
        parentName,
        sortOrder: row.sortOrder,
        ...(renumbered > 0 ? { renumbered } : {}),
      },
      ip,
    });
    return this.toNode(row);
  }

  // 只收 dto（2026-10-29）：id 来自 `CategoryUpdateSchema`。此前参数类型写 CategorySaveDto
  // （不含 id），控制器却传 CategoryUpdateDto——多出来的 id 被结构化类型"吃掉"，两个来源
  // 长期共存且编译器不报。
  async update(dto: CategoryUpdateDto, operator: JwtUserPayload, ip: string) {
    const id = BigInt(dto.id);
    const targetParentId = dto.parentId != null ? BigInt(dto.parentId) : null;
    const { row, before, parentChanged, sortOrderTo, renumbered, changed } = await guardDb(
      () =>
        this.withStructureLock(async (tx) => {
          const rows = await this.loadRows(tx);
          const before = rows.find((r) => r.id === id);
          if (!before) {
            throw new BizException(ERR.PRODUCT.CATEGORY_NOT_FOUND, '分类不存在或已被删除');
          }
          // 乐观锁（2026-11-01，与品牌/单位同口径）：锁内比对手上的快照是否已过期。
          // 分类的结构写本来就被咨询锁串行化，所以这里比的不是"能否安全写"，而是
          // "调用方的意图是否基于过时快照"——B 的旧弹窗只改上级，却会把 name 一起写回，
          // 不拦就等于静默覆盖 A 的改名。放在业务校验之前：快照都过期了，
          // 拿旧数据推出来的"超 5 级/成环"也没有说服力。
          if (before.version !== dto.version) {
            throw new BizException(
              ERR.PRODUCT.CATEGORY_VERSION_CONFLICT,
              '该分类已被他人修改，请刷新后重试',
            );
          }
          const parentChanged = before.parentId !== targetParentId;
          // 无变化不写库、不写审计、不自增 version（P3-5）：同一个弹窗被重复确认很常见，
          // 每次都落一次 UPDATE + 一条"名→名"的日志只会污染审计并让别人的弹窗失效。
          // 判据只有两件：name 与 parentId。update 已不收 sortOrder（2026-11-01），
          // 位置只可能因"换父落末位"而变，那是 parentChanged 分支的事。
          if (!parentChanged && before.name === dto.name) {
            return {
              row: before,
              before,
              parentChanged,
              sortOrderTo: null,
              renumbered: 0,
              changed: false as const,
            };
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
          this.assertSiblingNameAvailable(rows, dto.name, targetParentId, id);
          // 换父级时旧 sortOrder 是原位置的编号，直接沿用会与新同级撞号（位置由 id 兜底决定，
          // 用户看到"拖过去却落在中间"）——跟新建同口径落到新同级末位，且走同一个
          // nextSiblingSortOrder：只归一新建、换父直接 max+1 的话，换父就成了唯一能写出
          // 契约外序号的路径（契约有上界、检测环境逐响应 parse，客户端当场报契约漂移）。
          // 值在锁内现读现算，不依赖调用方快照，所以"别人刚拖过序"不会让它算错。
          // 不换父级就不写该列：编辑不参与排序（2026-11-01，见 CategoryUpdateSchema）。
          let sortOrder: number | undefined;
          let renumbered = 0;
          if (parentChanged) {
            ({ sortOrder, renumbered } = await this.nextSiblingSortOrder(tx, rows, targetParentId));
          }
          // 写入用「写+返」而不是「写+再查」（品牌 updateManyAndReturn 同口径）：省一次往返，
          // 且拿到的必然是本次写的值——回读那两步之间可能被他人再改一次，审计会记成别人的名字。
          // where 带 version 是 CAS 兜底：上面已在锁内比过一次，这里再钉一次是为了覆盖
          // 不经咨询锁的写入口（直连 SQL / 将来的批量导入）；空数组即"版本又被改了"。
          const updated = await tx.category.updateManyAndReturn({
            where: { id, version: dto.version },
            data: {
              name: dto.name,
              ...(sortOrder != null ? { sortOrder } : {}),
              ...(parentChanged ? { parentId: targetParentId } : {}),
              version: { increment: 1 },
            },
          });
          const row = updated[0];
          if (!row) {
            // 空数组二义：行已被删（NOT_FOUND）或 version 已被绕过锁的写入口改掉
            const exists = await tx.category.findUnique({ where: { id }, select: { id: true } });
            if (!exists) {
              throw new BizException(ERR.PRODUCT.CATEGORY_NOT_FOUND, '分类不存在或已被删除');
            }
            throw new BizException(
              ERR.PRODUCT.CATEGORY_VERSION_CONFLICT,
              '该分类已被他人修改，请刷新后重试',
            );
          }
          return {
            row,
            before,
            parentChanged,
            sortOrderTo: sortOrder ?? null,
            renumbered,
            changed: true as const,
          };
        }),
      {
        unique: CATEGORY_NAME_DUPLICATED,
        notFound: { code: ERR.PRODUCT.CATEGORY_NOT_FOUND, message: '分类不存在或已被删除' },
        // DB 兜底（B7）：目标上级被删时 FK Restrict → P2003。应用内 delete 已进同一把结构锁，
        // 该窗口在本服务里不存在；这层留给直连 SQL 与其他写入口。
        fk: { code: ERR.PRODUCT.CATEGORY_NOT_FOUND, message: '上级分类不存在' },
        context: 'categoryUpdate',
      },
    );
    // 无变化（重复确认）不落库也不写审计：上面已短路，这里守住"日志只记真改动"
    if (!changed) return this.toNode(row);

    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.CATEGORY_UPDATE,
      targetId: row.id,
      targetDesc: `分类 ${row.name}`,
      // 变的是"哪个维度"必须能复盘：换父级记 from/to，排序变化记 from/to，
      // 名字用 nameFrom/nameTo（此前叫 before/after，但与 parentIdFrom/To 不成体系，
      // 且读日志的人得先猜 before 指的是什么）
      detail: {
        nameFrom: before.name,
        nameTo: row.name,
        ...(parentChanged
          ? {
              parentMoved: true,
              parentIdFrom: before.parentId != null ? Number(before.parentId) : null,
              parentIdTo: targetParentId != null ? Number(targetParentId) : null,
            }
          : {}),
        // 换父级时服务端自选的"同级末位"序号也要留证（P3-2）：否则复盘移动只能看到
        // 父子关系变了，看不出它落在第几位，而"落在中间"正是排序类问题的典型症状
        ...(sortOrderTo != null && sortOrderTo !== before.sortOrder
          ? { sortOrderFrom: before.sortOrder, sortOrderTo }
          : {}),
        // 换父把目标同级整组归一了几行（与新建同口径）：非 0 时"为什么这些兄弟的序号
        // 一起变了"要能从这条日志答上来
        ...(renumbered > 0 ? { renumbered } : {}),
      },
      ip,
    });
    return this.toNode(row);
  }

  // 同级拖拽排序：ids 为该父级下排序后的全量同级 id，按顺序重写 sortOrder
  async sort(dto: CategorySortDto, operator: JwtUserPayload, ip: string) {
    const ids = dto.ids.map((n) => BigInt(n));
    const expectedParent = dto.parentId == null ? null : BigInt(dto.parentId);
    const sameParent = (p: bigint | null) => (p == null ? expectedParent === null : p === expectedParent);
    // 校验与写入放同一事务，且与新建/改名/删除共用同一把结构锁（2026-10-30）：
    // 此前只有事务、没有锁，新建在锁里算"同级 max+1"、排序在锁外重写位次，两边基于
    // 不同时刻的账面各自算 → 同级重号（表现为"拖过去落在中间"），且并发新建会让
    // 齐全性校验莫名失败、提示"请刷新后重试"。分类是低频字典，排序多等几十毫秒
    // 换"拖一次就一定生效"，符合本域既有的串行化取舍。
    const { parentName, items } = await guardDb(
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
          // 齐全性：① 提交的 id 全部存在且同父级；② 数量与该父级下实际同级数相等
          // （少发一个同级 = 前端视图过期，未列出的行会与列表项并列 sortOrder）
          const total = await tx.category.count({ where: { parentId: expectedParent } });
          // 三种原因分开报（P3-4）：混入异父 id 是调用方拼错了，缺行/多行是视图过期，
          // 行被并发删除由下方 P2025 兜。此前一律复用 CATEGORY_NOT_FOUND，日志会把
          // "视图过期"计成"分类不存在"，排障时看不出是哪一类。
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
          // 整组重写（见 writeSortOrders）：单条语句只写 sort_order、不动 version，
          // 与新建的整组归一同一套写法。
          // 父级一并下传：谓词里再校一次"这行还在这组"，越组写入会变成少写 → 下面断言回滚
          const affected = await this.writeSortOrders(tx, expectedParent, ids);
          // 齐全性已在锁内校验过，理论上必然是全中；留这条断言是因为"写影响行数 < 提交数"
          // 只有一种来源——有人绕过结构锁直接改表，此时宁可整单回滚也不要写进半套序号。
          if (affected !== ids.length) {
            throw new BizException(
              ERR.PRODUCT.CATEGORY_STRUCTURE_CHANGED,
              '分类结构已变化，请刷新后重试',
            );
          }
          return {
            parentName: parent?.name ?? null,
            items: ids.map((id) => ({ id: Number(id), name: nameById.get(id) ?? '' })),
          };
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
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.CATEGORY_SORT,
      // 一级排序没有目标父级，记为 null（原用 0n 顶替，与真实 id 域混在一起）
      targetId: expectedParent,
      // 二级排序必须能看出"排的是哪一组"：只有"N 项"的话，读日志得先反查 parentId 才知道
      targetDesc:
        parentName == null
          ? `一级分类排序（${ids.length} 项）`
          : `分类排序（${parentName}，${ids.length} 项）`,
      // items 保顺序、保名字：行删掉后只凭 id 无法复盘操作对象（坑 134）。
      // 不再另存一份 ids（2026-11-01）：顺序已经由 items 表达，1000 项时两份数组约 20KB/条，
      // 而 operation_logs 只增不改——重复存一份等于永久付两倍存储
      detail: { parentId: dto.parentId, parentName, items },
      ip,
    });
    return { success: true as const };
  }

  // 删除（2026-10-30）：① 进结构锁——原先三次检查全在锁外、删除单独一句，与 create/update
  // 的串行化协议不对称，并发建子分类时删父级撞 FK，会被 fk 映射翻成"有商品挂上了该分类"，
  // 与真实原因（子分类）错位；进锁后子分类判定是确定的（建/移/删全部排队），FK 只剩
  // "商品并发引用"一种来源（商品写入不走这把锁），下面那句文案才成立。
  // ② 版本令牌（2026-11-01 由可选改必填）：用户删的是"他正在看的那棵树上的那一行"，若期间
  // 被他人改名/移动，应当拒掉让他刷新，而不是照删。做成可选时"不带版本"就是关掉防护，
  // 而唯一的调用方（UI 的删除按钮）本来就带——与编辑的 version 必填同口径。
  async delete(dto: CategoryIdDto, operator: JwtUserPayload, ip: string) {
    const categoryId = BigInt(dto.id);
    const { deleted, name, parentId, parentName } = await guardDb(
      () =>
        this.withStructureLock(async (tx) => {
          // 锁内先读一次：名字/上级给审计用（行删了就再也查不到，坑 134），版本给"看到即删"
          // 判定，顺便判存在性——不存在即幂等成功，重复点/网络重试不该报错（与品牌/单位
          // 同口径，坑 130）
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
            return { deleted: false, name: '', parentId: null, parentName: null };
          }

          // 版本先于子级/引用（与品牌/单位删除同序）：两条同时成立时先说"你看到的这条已经
          // 变了"——此时该刷新看当下状态，而不是跑去改一堆商品。version 必填，与编辑对齐
          // （见 CategoryIdSchema 的注释）："不带版本就当没冲突"等于把防护交给调用方自觉。
          // 这里只比对、不写 CAS WHERE + 事后区分：分类的结构写全部序列化在同一把锁内，
          // "比版本 → 删除"之间没有窗口，不像品牌那样需要处理"并发已删/版本已变"两种落空。
          if (before.version !== dto.version) {
            throw new BizException(
              ERR.PRODUCT.CATEGORY_VERSION_CONFLICT,
              '该分类已被他人修改，请刷新后重试',
            );
          }

          // 规则 D2：有子分类不可删（先清子类）。数量进文案——用户要知道是一个还是十个，
          // 否则只能自己展开树去数（这个 count 本来就要打，读到的数别白读）
          const childCount = await tx.category.count({ where: { parentId: categoryId } });
          if (childCount > 0) {
            throw new BizException(
              ERR.PRODUCT.CATEGORY_HAS_CHILDREN,
              `该分类下存在 ${childCount} 个子分类，请先删除子分类`,
            );
          }
          // 被商品引用不可删（DB 外键 RESTRICT 兜底）。快路径只判"有无引用"（命中即停），
          // 计数只在被拒时补一次——文案要说清"几个商品在用"，并且告诉用户去哪看：
          // 商品列表默认勾着「隐藏停用商品」，若引用方全是停用商品，按分类筛过去会是空表
          const referenced = await tx.product.findFirst({
            where: { categoryId },
            select: { id: true },
          });
          if (referenced) {
            const refCount = await tx.product.count({ where: { categoryId } });
            throw new BizException(
              ERR.PRODUCT.IN_USE,
              `该分类已被 ${refCount} 个商品引用，无法删除（可在商品列表按分类筛选查看，停用商品需先取消勾选「隐藏停用商品」）`,
            );
          }
          // deleteMany 而非 delete：行已不在时 count=0 → 幂等成功，不抛 P2025
          const result = await tx.category.deleteMany({ where: { id: categoryId } });
          return {
            deleted: result.count > 0,
            name: before.name,
            parentId: before.parentId,
            parentName: before.parent?.name ?? null,
          };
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
    if (!deleted) return { success: true as const };

    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.CATEGORY_DELETE,
      targetId: categoryId,
      targetDesc: `分类 ${name}${parentName == null ? '（一级）' : `（上级：${parentName}）`}`,
      // 同级唯一意味着不同父级可以同名：没有上级 id/名字，两条同名删除记录分不开
      detail: { parentId: parentId == null ? null : Number(parentId), parentName },
      ip,
    });
    return { success: true as const };
  }

  // 结构写串行化：防环/深度封顶都是"读后写"判定，两边并发各自通过校验就会落成环。
  // 事务级咨询锁在 commit/rollback 时自动释放，键是固定常量（单库内唯一，仅本域使用）。
  //
  // 三条使用约束（改这里之前先读，踩过才写的）：
  // 1. 只许最外层调用：回调里再调一个带锁方法，内层 $transaction 会换一条连接去等外层
  //    已持有的锁 = 自锁，撑到事务 timeout 才炸（P2028）。要在锁内复用逻辑，就把 tx
  //    传进 helper，而不是再调一次本方法。
  // 2. 锁键全局唯一：新增锁键前先全仓 grep，撞值不会报错，只会让两处莫名互相排队。
  // 3. 每个等锁的事务占一条池连接（DB_POOL_MAX 默认 10）：并发写接近池上限时，先倒下的
  //    是别的接口（取连接超时 P2024），不是这里；两者都已被 guardDb 翻成"操作繁忙"。
  //
  // 事务预算显式声明（2026-10-30，原来吃框架默认 5s/2s）：
  // - timeout 从 BEGIN 起算，**排队等锁的时间也算在里面**，所以它是"排队 + 干活"的总预算。
  // - 默认 5s 在锁竞争下会先于业务失败，给到 10s；仍远小于连接级 statement_timeout=30s。
  // - 注意它不是硬墙钟：超时不会打断"正在等锁"的那条语句，等锁结束、下一条语句执行时
  //   Prisma 才发现事务已过期并抛 P2028（真库实测：锁被占 13s 时请求在 13.2s 才失败，
  //   日志写明"timeout 10000ms, however 13087ms passed"）。**硬墙钟由下面的 lock_timeout
  //   提供**——它在等锁第 5 秒就取消语句（55P03），不用陪跑到事务过期。
  // - 干活那侧的上界由 CATEGORY_SORT_IDS_MAX 决定（当前 1000 项，单条整组重写实测 ~250ms）；
  //   改那个常量时要回来重算这笔账。
  private async withStructureLock<T>(
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(
      async (tx) => {
        // 等锁上限 5s（2026-10-30）：set_config 的第三个参数 true = 只对本事务生效，
        // 提交/回滚即失效，不会污染连接池里后续复用的连接（SET 不带 LOCAL 才会）。
        // 为什么必须给：没有它时"抢不到锁"要陪跑到事务 timeout（实测 13.2s），而这
        // 期间每笔请求都占着一条池连接（池只有 10 条），排队会扩散成其他接口取不到
        // 连接；有它之后排队请求 5s 就让路。55P03 已被 guardDb 翻成「操作繁忙」。
        // 约束：本事务内唯一会长时间等锁的就是下面这把咨询锁；若将来在回调里加了
        // 会等行锁的语句，5s 会连行锁一起打断，届时要么调大、要么把那部分挪出事务。
        await tx.$executeRaw`SELECT set_config('lock_timeout', ${CATEGORY_LOCK_WAIT}, true)`;
        // 必须用 $executeRaw：pg_advisory_xact_lock 返回 void 列，$queryRaw 会去反序列化
        // 这一列并抛 P2010「Failed to deserialize column of type 'void'」——而 P2010 会被
        // guardDb 当并发写冲突翻译成「数据正被其他操作修改」，于是每次建档/改名都假报冲突。
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${CATEGORY_STRUCTURE_LOCK})`;
        return fn(tx);
      },
      { timeout: 10_000, maxWait: 3_000 },
    );
  }

  // 层级判定所需的全部行：一次读全，深度/环/同级名/末位序号都在内存算。
  // **必须一次性读**（不要改成逐层 findUnique）：移动一次分类的判定要 6~11 次往返，
  // 而这里是 1 次；且读在锁内，check-then-act 拿到的是串行化后的快照。
  // 回归锁：service.test.ts 断言每次结构写里 category.findMany 恰好 1 次。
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

  // 同级末位序号：新建（缺省追加）与换父（落新同级末位）共用（2026-11-01，P1）。
  // 序号顶到契约上界时先把同级整组归一再落 n+1——这一步此前只在新建里有，换父直接
  // max+1 就写出了契约外的序号（`CategoryNodeSchema.sortOrder` 有上界，检测环境逐响应
  // parse，分类树/商品表单级联会当场报契约漂移）。两条路共用同一份归一逻辑，
  // 也就不存在"只修一边"的再次分叉。
  // 不变式：归一后的序号 = 兄弟数 + 1，只有同级 ≥ CATEGORY_SORT_ORDER_MAX 时才可能越界
  // （现实中不存在，不为它写永远跑不到的分支）。但**把上界调小**时要先决定"同级数超过
  // 新上界的组怎么办"：对齐到 CATEGORY_SORT_IDS_MAX（1000）会静默写出契约外的序号。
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

  // 把一批同级分类的 sortOrder 整组重写成 1..n（单条 UPDATE ... FROM (VALUES ...)）。
  // 两个调用方共用：拖拽排序（ids 即用户排好的全序）、新建时序号顶到契约上界的整组归一。
  // 逐行 update 是 N 次往返（1000 项实测 1.6s，且这段时间一直握着结构锁），单条语句的
  // 成本与行数无关（2000 行 121ms）。
  // 只写 sort_order 一列，**不动 version**（2026-11-01）：位置是同一父级下的组内相对顺序，
  // 不是单行属性；整组重写幂等，且与所有结构写共用同一把咨询锁串行，用行级令牌守它只会
  // 制造误报（别人拖一次序，你开着的改名弹窗就报"已被他人修改"）。"旧快照把旧顺序打回去"
  // 那条路已在另一头切断：update 不再收 sortOrder（CategoryUpdateSchema.omit），旧弹窗保存
  // 根本写不到这一列。两条是一对，只改一边就错——只停 version 自增而 update 仍能写位置，
  // 旧弹窗会把整组顺序静默改回去；只停 update 而 sort 仍涨版本，误报依旧。
  // 也不写 parentId：排序不能越权移动（换父是 update 的职责）。
  //
  // 谓词里的 parentId 不是冗余（2026-10-31）：只按 id 匹配时，"这些行还在这一组"全靠调用方
  // 的预检担保，而预检是 SELECT、写入是 UPDATE——中间若有绕过结构锁的直改表把某行挪到别的
  // 父级，这一行仍会被重写，于是**另一组**的序号被这组的 1..n 覆盖出重号，而调用方的
  // `affected === 期望数` 依然成立（行数没少），断言不会报。带上父级后这种越组写入会变成
  // 少写几行 → 调用方断言触发 → 整单回滚，宁可让用户重试也不串组。
  // 重复 id 不需要在这里拦：PG 每个目标行只更新一次，affected 会小于 ids.length，由调用方
  // 的断言兜住（sort 更早一步就会被 rows.length !== ids.length 拦下）。
  private async writeSortOrders(
    tx: Prisma.TransactionClient,
    parentId: bigint | null,
    ids: bigint[],
  ): Promise<number> {
    // 空数组是硬前提：Prisma.join([]) 直接抛 TypeError（Expected `join([])` to be called with
    // an array of multiple elements），落成 500。两个调用方现在都不可能传空（sort 的 ids 有
    // min(1)；归一分支能进来就说明已有兄弟），这里兜的是"契约被绕过"和将来的第三个调用方。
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

  // 同级重名预检：**提示层**，不是防重保证——真正的防重是 (parent_id, lower(name)) 唯一索引
  // （一级是 name 上的 partial unique），并发窗口由它兜底（B7），撞了由 guardDb 翻成同一份
  // 码与文案（CATEGORY_NAME_DUPLICATED）。
  // 为什么留着、而不照品牌/单位删掉（那边改成 P2002 后 refineNameConflict 回查）：rows 是结构
  // 锁内本来就要读的全表快照，一次内存比对零额外 SQL，比"写失败再回查一次"更快、文案更早到位。
  // 它今天**不多拦任何一类情况**：入参已过 requiredTextField（L1 单行：剥不可见 + 空白压缩 + trim），存量名也由
  // 迁移 20261028000012 按同口径重跑过，所以"归一后名相等" ⇔ "lower(name) 相等"，唯一索引即
  // 覆盖 toCompareKey 的口径（2026-11-01 口径收敛；此前写的理由"存量脏档名带零宽、DB 匹配不上"
  // 在迁移之后已不成立）。
  // 可删前的两个前提：① 存量名已归一；② 所有写入口都过 requiredTextField（目前只有本服务，商品导入对
  // 未知分类路径是报错、不建档）。删掉不丢正确性，只丢"更快且与 DB 兜底同文案"的提示。
  // 归一用 toCompareKey（与全仓"档案按名匹配"同口径）；它与 PG lower() 在土耳其 İ 这类码点上
  // 不完全等价——预检是近似层，两种偏差都无害：预检放过而 DB 拒时，guardDb 给出同一句文案。
  // parentId 为目标父级（null = 一级，查全域）；excludeId 供编辑时排除自身——只改大小写/零宽
  // 形态的改名（"PC" → "pc"）归一后与自己相同，不排除就会自己撞自己。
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
