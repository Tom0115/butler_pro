import { Injectable } from '@nestjs/common';
import { BRAND_STATUS, BRAND_STATUS_NAMES, ERR, LOG_ACTIONS, LOG_MODULES } from '@butler/api-contracts';
import type {
  BrandBatchDeleteResult,
  BrandBatchIdsDto,
  BrandBatchStatusDto,
  BrandBatchStatusResult,
  BrandDto,
  BrandEnsureDto,
  BrandEnsureResult,
  BrandIdDto,
  BrandListQuery,
  BrandSaveDto,
  BrandUpdateDto,
  BrandUsageQuery,
  BrandUsageResult,
} from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { guardDb } from '../../../common/prisma/guard-db.js';
import { isPrismaKnownError, PRISMA_CODES } from '../../../common/prisma/prisma-codes.js';
import { formatDateTime } from '../../../common/utils/date.js';
import { escapeLikePattern } from '../../../common/utils/like-escape.js';
import { buildBrandSearchText } from '../../../common/utils/search-text.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import {
  disabledMessage,
  findMasterDataByName,
  refineNameConflict,
} from './master-data-name.js';
import type { ArchiveNameConflictDetails } from './master-data-name.js';
import { applyStatementBudget, businessTxOptions } from '../../../common/db/statement-budget.js';
import { metrics } from '../../../common/metrics/metrics.js';
import { completeIdempotency } from '../../../common/idempotency/idempotency.complete.js';

// 品牌检索 where：品牌列表与下拉共用 search_token（名称+全拼+首字母，统一小写空格分隔），单位/分类仍只按名搜；OR name 兜底回填未跑或旧行 token 为空的情况，拼音与首字母只有 token 能命中（存量需跑 db:backfill:brand-token）。
export function brandKeywordWhere(keyword?: string) {
  const term = keyword?.trim().toLowerCase();
  if (!term) return {};
  const escaped = escapeLikePattern(term);
  return {
    OR: [
      { searchToken: { contains: escaped } },
      { name: { contains: escaped, mode: 'insensitive' as const } },
    ],
  };
}

// 品牌档案：CRUD + 录表单选项 + 联想随手建；忽略大小写的名匹配统一走 master-data-name.ts 原语；search_token 随建/改写入（方案 A），改名不再重算商品 search_text，读侧两段式；业务不变式由 e2e brand-rules 看守。
@Injectable()
export class MasterDataBrandService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
  ) {}

  async list(query: BrandListQuery) {
    // 关键字走品牌专用 search_token；status 缺省 = 不过滤（管理视角默认看到停用档），传值即按状态过滤
    const where = {
      ...brandKeywordWhere(query.keyword),
      ...(query.status ? { status: query.status } : {}),
    };
    // 服务端分页：按 page/pageSize 切片并回 total。
    // 两个查询必须落在同一个只读快照（RepeatableRead）里：否则并发建档/删档时会返回「total=21 但 list=[]」这种自相矛盾的页
    const [rows, total] = await this.prisma.$transaction(
      [
        this.prisma.brand.findMany({
          where,
          orderBy: { id: 'asc' },
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
          // 只取 DTO 用到的列（含乐观锁 version；表里 creator_id/updated_at 不拉）
          select: { id: true, name: true, status: true, remark: true, createdAt: true, version: true },
        }),
        this.prisma.brand.count({ where }),
      ],
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    // 引用商品数只对当页做一次 groupBy 避免 N+1；未被任何商品引用的品牌不在结果里，记 0
    const counts = rows.length
      ? await this.prisma.product.groupBy({
          by: ['brandId'],
          where: { brandId: { in: rows.map((r) => r.id) } },
          _count: { _all: true },
        })
      : [];
    const countOf = new Map(
      counts.map((c) => [c.brandId?.toString() ?? '', c._count._all] as const),
    );
    return {
      list: rows.map((r) => ({
        ...this.toDto(r),
        productCount: countOf.get(r.id.toString()) ?? 0,
      })),
      total,
    };
  }

  // 品牌引用明细（列表点商品数进抽屉）：分页返回该品牌下商品；品牌不存在报 BRAND_NOT_FOUND
  async usage(query: BrandUsageQuery): Promise<BrandUsageResult> {
    const brand = await this.prisma.brand.findUnique({
      where: { id: BigInt(query.id) },
      select: { id: true },
    });
    if (!brand) throw new BizException(ERR.PRODUCT.BRAND_NOT_FOUND, '品牌不存在或已被删除');
    const where = {
      brandId: BigInt(query.id),
      ...(query.keyword
        ? {
            OR: [
              { name: { contains: escapeLikePattern(query.keyword), mode: 'insensitive' as const } },
              { code: { contains: escapeLikePattern(query.keyword), mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };
    // 同一只读快照（RepeatableRead）：rows 与 total 必须同源，否则并发写会让抽屉里「共 N 个」和列表对不上
    const [rows, total] = await this.prisma.$transaction(
      [
        this.prisma.product.findMany({
          where,
          orderBy: { id: 'asc' },
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
          select: { id: true, code: true, name: true, spec: true, status: true },
        }),
        this.prisma.product.count({ where }),
      ],
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    return {
      list: rows.map((r) => ({
        id: Number(r.id),
        code: r.code,
        name: r.name,
        spec: r.spec,
        status: r.status as BrandUsageResult['list'][number]['status'],
      })),
      total,
    };
  }

  async create(dto: BrandSaveDto, operator: JwtUserPayload, ip: string) {
    // 建档、审计、幂等回填同事务（九段第 6~9 段）：三步之间进程被杀，不会留下「建了但无痕」或「已提交但回填没写、租约到期重跑再建一条」
    return guardDb(
      () =>
        this.prisma.$transaction(async (tx) => {
          await applyStatementBudget(tx);
          const row = await tx.brand.create({
            data: {
              name: dto.name,
              // 品牌检索令牌（方案 A）：名称+拼音全拼+首字母，读侧两段式用；与商品档案同源 expandTerm
              searchToken: buildBrandSearchText(dto.name),
              // 建档时空备注与不填等价，统一落 null（契约 nullableTextField 会把空串归一成 null）
              remark: dto.remark ?? null,
              creatorId: BigInt(operator.sub),
            },
          });
          await this.opLog.log(
            {
              userId: BigInt(operator.sub),
              username: operator.username,
              module: LOG_MODULES.PRODUCT,
              action: LOG_ACTIONS.BRAND_CREATE,
              targetId: row.id,
              targetDesc: `品牌 ${row.name}`,
              ip,
            },
            { tx },
          );
          const created = this.toDto(row);
          await completeIdempotency(tx, created);
          return created;
        }, businessTxOptions()),
      { unique: { code: ERR.PRODUCT.BRAND_EXISTS, message: '品牌名称已存在' }, context: 'brandCreate' },
    ).catch((e) => refineNameConflict(this.prisma, 'brand', '品牌', dto.name, e));
  }

  async update(dto: BrandUpdateDto, operator: JwtUserPayload, ip: string) {
    // 方案 A：品牌检索信息在 search_token 表，改名只更新本行不再重算引用商品；id 只从 dto 取。
    // 现值读取搬进事务（2026-11-05）：事务外读到的 before 一旦被拿去算派生值就是 check-then-act，
    // 放进事务既让「是否真的变」判定与写看到同一份数据，也把 before 的用途钉死在「只喂审计」。
    // 乐观锁 CAS：updateManyAndReturn 用复合 where{id,version} 同语句写+返（PG RETURNING），省一次往返且避开「回读窗口记成别人名字」；空数组再回查区分 NOT_FOUND 与版本冲突（坑 74：禁把秒级 updated_at 当令牌）
    // 写、审计、幂等回填同事务：CAS 成功与「记了日志、回填了响应」必须一起提交（九段第 6~9 段）
    return guardDb(
      () =>
        this.prisma.$transaction(async (tx) => {
          await applyStatementBudget(tx);
          const before = await tx.brand.findUnique({
            where: { id: BigInt(dto.id) },
            select: {
              id: true,
              name: true,
              status: true,
              remark: true,
              version: true,
              createdAt: true,
            },
          });
          if (!before) {
            throw new BizException(ERR.PRODUCT.BRAND_NOT_FOUND, '品牌不存在或已被删除');
          }

          // 真变化判定（与坑 167 同源）：没动的列不进 data——不涨 version（否则打废别人的令牌 = 假冲突），
          // 也不记审计（否则多一条「改前 = 改后」的噪声）。status/remark 的 undefined 是「不改动」，null 才是「清空」；
          // name 的 undefined 同样表示不改名（2026-11-05 差量提交）：只改状态/备注的请求不带 name，
          // 服务端绝不能拿 undefined 去覆盖库里现有的名字——那正是「换了新令牌后整份表单重发」会静默吃掉的他人改动
          const patch = {
            ...(dto.name !== undefined && dto.name !== before.name
              ? { name: dto.name, searchToken: buildBrandSearchText(dto.name) }
              : {}),
            ...(dto.status !== undefined && dto.status !== before.status
              ? { status: dto.status }
              : {}),
            ...(dto.remark !== undefined && dto.remark !== before.remark
              ? { remark: dto.remark }
              : {}),
          };
          const nameChanged = 'name' in patch;
          const statusChanged = 'status' in patch;
          const remarkChanged = 'remark' in patch;
          if (!nameChanged && !statusChanged && !remarkChanged) {
            // 没有可写的变化：直接回当前行（version 不前进）。陈旧的令牌 + 确实没改内容 → 返回成功，而不是凭空造一个冲突
            const unchanged = this.toDto(before);
            await completeIdempotency(tx, unchanged);
            return unchanged;
          }

          const rows = await tx.brand.updateManyAndReturn({
            where: { id: BigInt(dto.id), version: dto.version },
            data: { ...patch, version: { increment: 1 } },
          });

          const row = rows[0];
          if (!row) {
            // 空数组二义：行已被删（NOT_FOUND）或 version 与库内不一致（并发丢失更新）
            const exists = await tx.brand.findUnique({
              where: { id: BigInt(dto.id) },
              select: { version: true },
            });
            if (!exists) throw new BizException(ERR.PRODUCT.BRAND_NOT_FOUND, '品牌不存在或已被删除');
            // details 是给程序用的（crud.md §6）：只给一句中文，前端只能让人自己去猜要不要刷新；
            // 带上 currentVersion 才可能「自动换令牌重试」或显示「已被改成第 N 版」
            metrics.inc('version_conflict_total', { domain: 'brand' });
            throw new BizException(
              ERR.PRODUCT.BRAND_VERSION_CONFLICT,
              '该品牌已被他人修改，请刷新后重试',
              { currentVersion: exists.version, expectedVersion: dto.version },
            );
          }

          await this.opLog.log(
            {
              userId: BigInt(operator.sub),
              username: operator.username,
              module: LOG_MODULES.PRODUCT,
              action: LOG_ACTIONS.BRAND_UPDATE,
              targetId: row.id,
              targetDesc: `品牌 ${row.name}`,
              detail: {
                // 只记真正变了的字段：仅改备注也写一对「改前=改后」的名字只会给审计添噪声，
                // 让「detail 里出现的字段 = 这次确实变更的字段」成为可依赖的口径
                ...(nameChanged ? { before: before.name, after: row.name } : {}),
                ...(statusChanged
                  ? { statusBefore: before.status, statusAfter: row.status }
                  : {}),
                // 备注改动可审计（此前漏记，P3 补齐）：null 表清空，undefined 不会出现在 row 上
                ...(remarkChanged
                  ? { remarkBefore: before.remark, remarkAfter: row.remark }
                  : {}),
              },
              ip,
            },
            { tx },
          );
          const updated = this.toDto(row);
          await completeIdempotency(tx, updated);
          return updated;
        }, businessTxOptions()),
      {
        unique: { code: ERR.PRODUCT.BRAND_EXISTS, message: '品牌名称已存在' },
        context: 'brandUpdate',
      },
    ).catch((e) => {
      // 没带 name 就不可能撞「同名」：这种错的细化既无意义也不该拿 undefined 去查库，原样上抛
      if (dto.name === undefined) throw e;
      return refineNameConflict(this.prisma, 'brand', '品牌', dto.name, e, BigInt(dto.id));
    });
  }

  // 请求体整体传入（与 brandUpdate/unitDelete 同口径）：id 与 version 同源于 BrandIdSchema，拆成两个标量入参会让签名读不出这个事实
  async delete(dto: BrandIdDto, operator: JwtUserPayload, ip: string) {
    // 版本判定、引用预检、CAS 删除、审计、幂等回填全在一个事务里（与 update 同口径）：事务外预读的 before 一旦拿去判「能不能删」
    // 就是 check-then-act，也会让审计文案记到一个已被改掉的名字；现在 before 只在事务内读、只喂判定与审计
    const result = await guardDb(
      () =>
        this.prisma.$transaction(async (tx) => {
          await applyStatementBudget(tx);
          const before = await tx.brand.findUnique({
            where: { id: BigInt(dto.id) },
            select: { name: true, status: true, version: true },
          });
          // 不存在即 NOT_FOUND（与单位/分类/商品一致，不保留「重复点也成功」的幂等例外；同键重试由幂等回放答复）
          if (!before) throw new BizException(ERR.PRODUCT.BRAND_NOT_FOUND, '品牌不存在或已被删除');

          // 版本先于引用检查（与 unitDelete 同口径）：两条同时成立先说「这条变了」，用户该刷新看当下状态而不是先去改一堆商品
          if (before.version !== dto.version) {
            metrics.inc('version_conflict_total', { domain: 'brand' });
            throw new BizException(
              ERR.PRODUCT.BRAND_VERSION_CONFLICT,
              '该品牌已被他人修改，请刷新后重试',
              // 与 update 同形状：带上当前版本，前端才能「只换令牌、内容不动再点一次」
              { currentVersion: before.version, expectedVersion: dto.version },
            );
          }

          // 规则 D2：被商品引用不可删；快路径 findFirst 命中即停，计数只在被拒时补一次，文案要说清几个商品在用并指向列表的引用商品抽屉
          const referenced = await tx.product.findFirst({
            where: { brandId: BigInt(dto.id) },
            select: { id: true },
          });
          if (referenced) {
            const refCount = await tx.product.count({ where: { brandId: BigInt(dto.id) } });
            throw new BizException(
              ERR.PRODUCT.IN_USE,
              `该品牌已被 ${refCount} 个商品引用，无法删除（可在列表点「引用商品数」查看）`,
            );
          }

          // 乐观锁：CAS 删除（deleteMany where id+version，version 必填——契约层已不允许缺省，坑 138）
          const deleted = await tx.brand.deleteMany({
            where: { id: BigInt(dto.id), version: dto.version },
          });
          if (deleted.count === 0) return { count: 0 };
          await this.opLog.log(
            {
              userId: BigInt(operator.sub),
              username: operator.username,
              module: LOG_MODULES.PRODUCT,
              action: LOG_ACTIONS.BRAND_DELETE,
              targetId: BigInt(dto.id),
              targetDesc: `品牌 ${before.name}`,
              detail: { name: before.name, status: before.status },
              ip,
            },
            { tx },
          );
          // 回填与删除同 commit：否则「删了、回填没写、租约到期重跑」会先报 NOT_FOUND 再被用户当成没删掉
          await completeIdempotency(tx, { success: true });
          return { count: deleted.count };
        }, businessTxOptions()),
      {
        // 并发兜底：删除瞬间有商品挂上该品牌（FK Restrict），此刻拿不到引用数，文案与批量删除的 fk 兜底同一句式
        fk: {
          code: ERR.PRODUCT.IN_USE,
          message: '删除瞬间有商品挂上了该品牌，本次未删除，请刷新后重试',
        },
        context: 'brandDelete',
      },
    );
    if (result.count === 0) {
      const still = await this.prisma.brand.findUnique({
        where: { id: BigInt(dto.id) },
        select: { id: true, version: true },
      });
      // 并发窗口内已被删也报 NOT_FOUND（非幂等口径，与单位/分类/商品一致）：调用方拿到的永远是「品牌不存在」
      if (!still) throw new BizException(ERR.PRODUCT.BRAND_NOT_FOUND, '品牌不存在或已被删除');
      metrics.inc('version_conflict_total', { domain: 'brand' });
      throw new BizException(
        ERR.PRODUCT.BRAND_VERSION_CONFLICT,
        '该品牌已被他人修改，请刷新后重试',
        { currentVersion: still.version, expectedVersion: dto.version },
      );
    }
    return { success: true as const };
  }

  // 批量启停（列表多选）：只改状态确实需要变化的行（已是目标状态的行跳过），并在同一 updateMany 里 version 自增——让持有旧 version 的编辑请求随即失效（与单条 update 的乐观锁语义一致）；这样 updated 是真实变更数，也避免对无变化行抖动 version/updated_at、误伤正在编辑的弹窗；停用只影响新建商品候选，历史商品引用不受影响（规则 D2）
  async batchStatus(
    dto: BrandBatchStatusDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<BrandBatchStatusResult> {
    const ids = dto.ids.map((n) => BigInt(n));
    // 写、审计、幂等回填同事务（与 create/update/delete 同口径）：批量启停是不可逆动作，进程在写与审计之间被杀不能留下「改了但无痕」；
    // 回填进事务后，同键重放直接回放 {updated, skipped}，而不是落到 where status != 目标 命中 0 行、报「更新了 0 个」再补一条 count=0 的审计
    return guardDb(
      () =>
        this.prisma.$transaction(async (tx) => {
          await applyStatementBudget(tx);
          // RETURNING 取真正变更的 id 再写审计：已是目标状态的行不进 where，直接记 dto.ids 会把没动过的行也算到这次操作头上
          const rows = await tx.brand.updateManyAndReturn({
            where: { id: { in: ids }, status: { not: dto.status } },
            data: { status: dto.status, version: { increment: 1 } },
            select: { id: true },
          });
          const changedIds = rows.map((r) => Number(r.id));
          const changedSet = new Set(changedIds);
          // 勾了却没改的行要分清是哪一种：行还在（already＝本来就是目标状态）还是已经没了（missing＝数据被别人删了）。
          // 只回 updated=0 会把「无事可做」和「数据变了」混成一句话，前端就无法给出该不该刷新列表的提示。
          const rest = dto.ids.filter((id) => !changedSet.has(id));
          const existing =
            rest.length > 0
              ? await tx.brand.findMany({
                  where: { id: { in: rest.map((n) => BigInt(n)) } },
                  select: { id: true },
                })
              : [];
          const existingSet = new Set(existing.map((r) => Number(r.id)));
          const skipped: BrandBatchStatusResult['skipped'] = rest.map((id) => ({
            id,
            reason: existingSet.has(id) ? 'already' : 'missing',
          }));
          await this.opLog.log(
            {
              userId: BigInt(operator.sub),
              username: operator.username,
              module: LOG_MODULES.PRODUCT,
              action: LOG_ACTIONS.BRAND_BATCH_STATUS,
              targetDesc: `品牌批量${BRAND_STATUS_NAMES[dto.status]}（${changedIds.length} 个）`,
              detail: {
                count: changedIds.length,
                status: dto.status,
                ids: changedIds,
                skipped: skipped.length,
              },
              ip,
            },
            { tx },
          );
          const result: BrandBatchStatusResult = { updated: changedIds.length, skipped };
          await completeIdempotency(tx, result);
          return result;
        }, businessTxOptions()),
      { context: 'brandBatchStatus' },
    );
  }

  // 批量删除：被商品引用的品牌跳过并回报原因，未引用的在一个事务里删除；并发挂商品导致的外键冲突由 guardDb 整批兜底（回滚为「本次未删除任何品牌」）；与单条删除的差别是批量不因个别品牌被引用而整批失败（列表多选场景要求部分成功）
  // 不变量：deleted + skipped.length === dto.ids.length —— 事务内锁读、锁不到的行补进 skipped（只靠 deleteMany 的 count，并发双删时会给出 {deleted:0, skipped:[]}，坑 170 的同款）
  async batchDelete(
    dto: BrandBatchIdsDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<BrandBatchDeleteResult> {
    const ids = dto.ids.map((id) => BigInt(id));
    const brands = await this.prisma.brand.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true },
    });
    const nameOf = new Map(brands.map((b) => [String(b.id), b.name]));
    // 引用预检一次 groupBy 拿回每个品牌挂了多少商品：用 groupBy 而非 distinct 的 findMany，后者慢在内存去重，且顺手把计数写进 skipped 的 reason
    const referenced = await this.prisma.product.groupBy({
      by: ['brandId'],
      where: { brandId: { in: ids } },
      _count: { _all: true },
    });
    const refCountOf = new Map(referenced.map((r) => [String(r.brandId), r._count._all]));

    const skipped: BrandBatchDeleteResult['skipped'] = [];
    const deletable: bigint[] = [];
    for (const id of dto.ids) {
      const name = nameOf.get(String(id));
      if (!name) {
        // 已被他人删除：批量里算跳过（带 #id 便于定位），不让整批失败
        skipped.push({ id, name: `#${id}`, reason: '不存在或已被删除' });
        continue;
      }
      const refCount = refCountOf.get(String(id));
      if (refCount) {
        skipped.push({ id, name, reason: `已被 ${refCount} 个商品引用` });
        continue;
      }
      deletable.push(BigInt(id));
    }

    const attempted = dto.ids.length;
    let deleted = 0;
    let finalSkipped = skipped;

    if (deletable.length > 0) {
      // 真删了几行以 deleteMany 的 count 为准（Prisma 7 无 deleteManyAndReturn）：锁读在事务内、删除前按 id 升序 FOR NO KEY UPDATE。
      // 品牌没有库存行要锁，锁序无环（商品域 inventories→products 的约束不适用），FK 取 FOR KEY SHARE 与 FOR NO KEY UPDATE 不冲突
      const outcome = await guardDb(
        () =>
          this.prisma.$transaction(async (tx) => {
            await applyStatementBudget(tx);
            const idList = Prisma.join(deletable.map((id) => Prisma.sql`${id}::bigint`));
            const locked = await tx.$queryRaw<Array<{ id: bigint; name: string }>>`
              SELECT id, name FROM brands WHERE id IN (${idList}) ORDER BY id FOR NO KEY UPDATE
            `;
            const alive = new Set(locked.map((r) => String(r.id)));
            const vanished = deletable.filter((id) => !alive.has(String(id)));
            const allSkipped = [
              ...skipped,
              ...vanished.map((id) => ({ id: Number(id), name: `#${id}`, reason: '不存在或已被删除' })),
            ];
            let count = 0;
            if (locked.length > 0) {
              const result = await tx.brand.deleteMany({ where: { id: { in: locked.map((r) => r.id) } } });
              count = result.count;
            }
            // 审计与删除同事务（进程中断不会留下「删了但无痕」）：detail 带 attempted 才能核对 deleted + skipped = attempted；
            // candidates 的名字取自锁读行（行删后就查不到名字了）
            await this.opLog.log(
              {
                userId: BigInt(operator.sub),
                username: operator.username,
                module: LOG_MODULES.PRODUCT,
                action: LOG_ACTIONS.BRAND_BATCH_DELETE,
                targetDesc: `品牌批量删除（${count} 个，跳过 ${allSkipped.length} 个）`,
                detail: {
                  attempted,
                  deleted: count,
                  candidates: locked.map((r) => ({ id: Number(r.id), name: r.name })),
                  skipped: allSkipped,
                },
                ip,
              },
              { tx },
            );
            // 批量部分成功的响应体也随事务一起提交：否则重跑会把「已删掉的」报成「不存在或已被删除」，用户看到的跳过原因全是假的
            await completeIdempotency(tx, { deleted: count, skipped: allSkipped });
            return { count, skipped: allSkipped };
          }, businessTxOptions()),
        {
          fk: {
            code: ERR.PRODUCT.IN_USE,
            message: '删除瞬间有商品挂上了引用，本次未删除任何品牌，请刷新后重试',
          },
          context: 'brandBatchDelete',
        },
      );
      deleted = outcome.count;
      finalSkipped = outcome.skipped;
    } else {
      // 全部被跳过：没有业务写，0 删除同样留痕（列表多选点一次删除必须能查到谁没删成）。
      // 仍然包一层事务：审计带 {tx} 时写库失败会抛，于是「报成功」与「有痕」必须同时成立——
      // 否则 opLog 内部 catch 会把失败吞掉，用户看到「已处理」，库里却查不到这次尝试（0 写入重试成本为零，宁可让用户重试）
      await this.prisma.$transaction(async (tx) => {
        await this.opLog.log(
          {
            userId: BigInt(operator.sub),
            username: operator.username,
            module: LOG_MODULES.PRODUCT,
            action: LOG_ACTIONS.BRAND_BATCH_DELETE,
            targetDesc: `品牌批量删除（0 个，跳过 ${skipped.length} 个）`,
            detail: { attempted, deleted: 0, candidates: [], skipped },
            ip,
          },
          { tx },
        );
        await completeIdempotency(tx, { deleted: 0, skipped });
      }, businessTxOptions());
    }

    return { deleted, skipped: finalSkipped };
  }

  // 返回全量（含停用，item 带 status）：停用品牌由前端灰显禁选，此处过滤会让编辑已挂停用品牌的商品时选项缺失、被表单误清 brandId；不设 take 上限（录商品表单一次拉全量本地过滤），关键字走品牌专用 searchToken 并回传供前端 filter
  async options(keyword?: string) {
    const rows = await this.prisma.brand.findMany({
      where: brandKeywordWhere(keyword),
      orderBy: { id: 'asc' },
      select: { id: true, name: true, status: true, searchToken: true },
    });
    // BigInt → Number（BigInt 无法 JSON 序列化，契约 id 为 number）；status 收窄成域枚举，避免 Prisma 的 string 当域值外传（越界应在服务端就炸）
    return {
      list: rows.map((r) => ({
        id: Number(r.id),
        name: r.name,
        status: r.status as BrandDto['status'],
        searchToken: r.searchToken,
      })),
    };
  }

  // 品牌联想随手建：已存在直接返回，不存在则新建并记日志（3.1）。查找忽略大小写防变体重档
  async ensure(dto: BrandEnsureDto, operator: JwtUserPayload, ip: string): Promise<BrandEnsureResult> {
    const existing = await findMasterDataByName(this.prisma, 'brand', dto.name);
    if (existing) {
      this.assertEnabled(existing);
      return { id: Number(existing.id), name: existing.name, created: false };
    }
    try {
      // 建档与审计同事务（与 create 同口径）：ensure 也会真的写库，「建了但无痕」是同一个失败模式。
      // 幂等豁免登记在 crud.md §3：本端点语义是「取到或建出来」，重放命中已有行返回 created:false 是如实回答「这次没有再建」
      const row = await guardDb(
        () =>
          this.prisma.$transaction(async (tx) => {
            await applyStatementBudget(tx);
            const created = await tx.brand.create({
              data: {
                name: dto.name,
                searchToken: buildBrandSearchText(dto.name),
                creatorId: BigInt(operator.sub),
              },
              select: { id: true, name: true },
            });
            await this.opLog.log(
              {
                userId: BigInt(operator.sub),
                username: operator.username,
                module: LOG_MODULES.PRODUCT,
                action: LOG_ACTIONS.BRAND_ENSURE,
                targetId: created.id,
                targetDesc: `品牌 ${created.name}（随手建）`,
                ip,
              },
              { tx },
            );
            return created;
          }, businessTxOptions()),
        { context: 'brandEnsure' },
      );
      return { id: Number(row.id), name: row.name, created: true };
    } catch (e) {
      // 并发窗口内另一请求先建：P2002 → 回读已有行（唯一性仍由 DB 唯一索引兜底），回读后同样复检停用，极小竞态下也不能把停用品牌挂到新商品上
      if (isPrismaKnownError(e, PRISMA_CODES.UNIQUE)) {
        const row = await findMasterDataByName(this.prisma, 'brand', dto.name);
        if (row) {
          this.assertEnabled(row);
          return { id: Number(row.id), name: row.name, created: false };
        }
      }
      throw e;
    }
  }

  // 停用品牌不得作新引用：ensure 主路径与 P2002 回读竞态共用同一判定与文案（单源在 master-data-name.ts 的 disabledMessage），防两处漂移出不同语义
  // 带 details 与 create/update 的重名冲突同形状（ArchiveNameConflictDetails）：调用方（商品表单「随手建」）才能指向具体那条停用档去启用，而不是只拿到一句文案
  private assertEnabled(row: { id: bigint; name: string; status: string }) {
    if (row.status === BRAND_STATUS.DISABLED) {
      const details: ArchiveNameConflictDetails = {
        reason: 'archive_disabled_conflict',
        existing: { id: Number(row.id), name: row.name, status: row.status },
      };
      throw new BizException(ERR.PRODUCT.BRAND_DISABLED, disabledMessage('品牌', row.name), details);
    }
  }

  private toDto(r: {
    id: bigint;
    name: string;
    status: string;
    remark: string | null;
    createdAt: Date;
    version: number;
  }): BrandDto {
    return {
      id: Number(r.id),
      name: r.name,
      status: r.status as BrandDto['status'],
      remark: r.remark,
      createdAt: formatDateTime(r.createdAt),
      version: r.version,
    };
  }
}
