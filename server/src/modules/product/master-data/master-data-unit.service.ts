import { Injectable } from '@nestjs/common';
import { ERR, LOG_ACTIONS, LOG_MODULES, UNIT_STATUS_NAMES } from '@butler/api-contracts';
import type {
  UnitBatchDeleteResult,
  UnitBatchIdsDto,
  UnitBatchStatusDto,
  UnitBatchStatusResult,
  UnitCreateDto,
  UnitDetailDto,
  UnitDto,
  UnitIdDto,
  UnitListQuery,
  UnitUpdateDto,
} from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { guardDb } from '../../../common/prisma/guard-db.js';
import { formatDateTime } from '../../../common/utils/date.js';
import { archiveKeywordWhere, refineNameConflict } from './master-data-name.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import { applyStatementBudget, businessTxOptions } from '../../../common/db/statement-budget.js';
import { metrics } from '../../../common/metrics/metrics.js';
import { completeIdempotency } from '../../../common/idempotency/idempotency.complete.js';

// 单位档案（5.5）：CRUD + 录商品表单选项；展示序 = id 升序（sortOrder 已砍，短下拉不承载查找效率）；唯一性由 DB unique 兜底（B7，前置查重只是快路径，P2002/P2025 由 guardDb 翻译）。写语义与品牌对齐：编辑/行内启停带 version CAS（禁 updated_at 当令牌，坑 74），删除带 version（必填），删除不是幂等语义——不存在即 NOT_FOUND，与品牌/分类/商品同口径。
// 九段（crud.md §1）：写命令一律「事务 + businessTxOptions + applyStatementBudget + 审计 {tx} + 事务内 completeIdempotency」，与品牌同构（单位没有 ensure、没有 creator_id/search_token，别照品牌补）。
@Injectable()
export class MasterDataUnitService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
  ) {}

  async list(query: UnitListQuery) {
    // 搜索忽略大小写 + 转义 %/_（与品牌/分类共用 archiveKeywordWhere）；status 缺省 = 不过滤，前端「隐藏停用单位」传 status=enabled
    const where = {
      ...archiveKeywordWhere(query.keyword),
      ...(query.status ? { status: query.status } : {}),
    };
    // 与品牌 list 同口径：rows 与 total 必须落在同一个只读快照（RepeatableRead），否则并发建档/删档会返回「total 说还有、list 空」
    const [rows, total] = await this.prisma.$transaction(
      [
        this.prisma.unit.findMany({
          where,
          orderBy: { id: 'asc' },
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
          // 只取 DTO 用到的列（不取 updated_at 等；units 表**没有** creator_id，那是 brands 的——别照品牌补）
          select: { id: true, name: true, status: true, version: true, createdAt: true },
        }),
        this.prisma.unit.count({ where }),
      ],
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    return {
      list: rows.map((r) => this.toDto(r)),
      total,
    };
  }

  // 单条详情：编辑冲突后的「重新加载最新数据」用。按 id 直取——与列表筛选、分页位置无关，
  // 因此不会出现「那行只是被停用、却因为当前筛选看不到而误报成已删除」（与品牌 detail 同因）
  async detail(query: UnitDetailDto): Promise<UnitDto> {
    const row = await this.prisma.unit.findUnique({
      where: { id: BigInt(query.id) },
      select: { id: true, name: true, status: true, version: true, createdAt: true },
    });
    if (!row) throw new BizException(ERR.PRODUCT.UNIT_NOT_FOUND, '单位不存在或已被删除');
    return this.toDto(row);
  }

  // create 不收 status（契约已拆 UnitCreateDto）：新建恒为启用；共用 save schema 时传了 status 会被静默丢弃。
  // 建档、审计、幂等回填同事务：三步之间进程被杀，不会留下「建了但无痕」或「已提交但回填没写、租约到期重跑再建一条」
  async create(dto: UnitCreateDto, operator: JwtUserPayload, ip: string) {
    return guardDb(
      () =>
        this.prisma.$transaction(async (tx) => {
          await applyStatementBudget(tx);
          const row = await tx.unit.create({
            data: { name: dto.name },
          });
          await this.opLog.log(
            {
              userId: BigInt(operator.sub),
              username: operator.username,
              module: LOG_MODULES.PRODUCT,
              action: LOG_ACTIONS.UNIT_CREATE,
              targetId: row.id,
              targetDesc: `单位 ${row.name}`,
              ip,
            },
            { tx },
          );
          const created = this.toDto(row);
          await completeIdempotency(tx, created);
          return created;
        }, businessTxOptions()),
      { unique: { code: ERR.PRODUCT.UNIT_EXISTS, message: '单位名称已存在' }, context: 'unitCreate' },
    ).catch((e) => refineNameConflict(this.prisma, 'unit', '单位', dto.name, e));
  }

  async update(dto: UnitUpdateDto, operator: JwtUserPayload, ip: string) {
    // id 只从 dto 取；before 搬进事务（2026-11-05，与品牌同口径）：事务外读到的 before 一旦被拿去算派生值就是 check-then-act，
    // 放进事务既让「是否真的变」判定与写看到同一份数据，也把 before 的用途钉死在「只喂判定与审计」。
    // 差量提交：name/status 缺省 = 不改动，未改的列不进 data（否则换令牌重发整份表单会静默覆盖他人刚改的字段，crud.md §12.1）；
    // 单位名不进 search_text、商品侧只存 unit_id，改名不重算商品（别照品牌补 searchToken）。
    return guardDb(
      () =>
        this.prisma.$transaction(async (tx) => {
          await applyStatementBudget(tx);
          const before = await tx.unit.findUnique({
            where: { id: BigInt(dto.id) },
            select: { id: true, name: true, status: true, version: true, createdAt: true },
          });
          if (!before) {
            throw new BizException(ERR.PRODUCT.UNIT_NOT_FOUND, '单位不存在或已被删除');
          }

          // 真变化判定（与坑 167 同源）：没动的列不进 data——不涨 version（否则打废别人的令牌 = 假冲突），也不记审计（否则多一条「改前 = 改后」的噪声）
          const patch = {
            ...(dto.name !== undefined && dto.name !== before.name ? { name: dto.name } : {}),
            ...(dto.status !== undefined && dto.status !== before.status
              ? { status: dto.status }
              : {}),
          };
          const nameChanged = 'name' in patch;
          const statusChanged = 'status' in patch;
          if (!nameChanged && !statusChanged) {
            // 没有可写的变化：直接回当前行（version 不前进）。陈旧令牌 + 确实没改内容 → 返回成功，而不是凭空造一个冲突
            const unchanged = this.toDto(before);
            await completeIdempotency(tx, unchanged);
            return unchanged;
          }

          // 乐观锁 CAS：updateManyAndReturn 用复合 where{id,version} 同语句写+返（PG RETURNING），省往返且避开「回读窗口记成别人名字」
          const rows = await tx.unit.updateManyAndReturn({
            where: { id: BigInt(dto.id), version: dto.version },
            data: { ...patch, version: { increment: 1 } },
          });

          const row = rows[0];
          if (!row) {
            // 空数组二义：行已被删（NOT_FOUND）或 version 与库内不一致（并发丢失更新）
            const exists = await tx.unit.findUnique({
              where: { id: BigInt(dto.id) },
              select: { version: true },
            });
            if (!exists) throw new BizException(ERR.PRODUCT.UNIT_NOT_FOUND, '单位不存在或已被删除');
            // details 是给程序用的（crud.md §6）：带上 currentVersion，前端才能「只换令牌、内容不动再点一次」
            metrics.inc('version_conflict_total', { domain: 'unit' });
            throw new BizException(
              ERR.PRODUCT.UNIT_VERSION_CONFLICT,
              '该单位已被他人修改，请刷新后重试',
              { currentVersion: exists.version, expectedVersion: dto.version },
            );
          }

          await this.opLog.log(
            {
              userId: BigInt(operator.sub),
              username: operator.username,
              module: LOG_MODULES.PRODUCT,
              action: LOG_ACTIONS.UNIT_UPDATE,
              targetId: row.id,
              targetDesc: `单位 ${row.name}`,
              detail: {
                // 只记真正变了的字段：让「detail 里出现的字段 = 这次确实变更的字段」成为可依赖的口径
                ...(nameChanged ? { before: before.name, after: row.name } : {}),
                ...(statusChanged
                  ? { statusBefore: before.status, statusAfter: row.status }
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
        unique: { code: ERR.PRODUCT.UNIT_EXISTS, message: '单位名称已存在' },
        context: 'unitUpdate',
      },
    ).catch((e) => {
      // 没带 name 就不可能撞「同名」：这种错的细化既无意义也不该拿 undefined 去查库，原样上抛
      if (dto.name === undefined) throw e;
      return refineNameConflict(this.prisma, 'unit', '单位', dto.name, e, BigInt(dto.id));
    });
  }

  // 请求体整体传入：id 与 version 永远同源于 UnitIdSchema，拆成两个标量时签名读不出「来自同一个请求体」，也与 update 只收 dto 的口径分叉
  async delete(dto: UnitIdDto, operator: JwtUserPayload, ip: string) {
    // 版本判定、引用预检、CAS 删除、审计、幂等回填全在一个事务里（与品牌/update 同口径）：
    // 事务外预读的 before 一旦拿去判「能不能删」就是 check-then-act，也会让审计文案记到一个已被改掉的名字
    const result = await guardDb(
      () =>
        this.prisma.$transaction(async (tx) => {
          await applyStatementBudget(tx);
          const before = await tx.unit.findUnique({
            where: { id: BigInt(dto.id) },
            select: { name: true, status: true, version: true },
          });
          // 不存在即 NOT_FOUND（与品牌/分类/商品一致，不保留「重复点也成功」的幂等例外；同键重试由幂等回放答复）
          if (!before) throw new BizException(ERR.PRODUCT.UNIT_NOT_FOUND, '单位不存在或已被删除');

          // 版本先于引用检查：两条同时成立先说「这条变了」——用户该刷新看当下状态，而不是先去改一堆商品
          if (before.version !== dto.version) {
            metrics.inc('version_conflict_total', { domain: 'unit' });
            throw new BizException(
              ERR.PRODUCT.UNIT_VERSION_CONFLICT,
              '该单位已被他人修改，请刷新后重试',
              { currentVersion: before.version, expectedVersion: dto.version },
            );
          }

          // 规则 D2：被商品引用不可删（应用层显式拦截给出可读文案）；快路径 findFirst 命中即停，不再回表数个数
          const referenced = await tx.product.findFirst({
            where: { unitId: BigInt(dto.id) },
            select: { id: true },
          });
          if (referenced) {
            throw new BizException(ERR.PRODUCT.IN_USE, '该单位已被商品引用，无法删除');
          }

          // 乐观锁：CAS 删除（deleteMany where id+version，version 必填——契约层已不允许缺省，坑 138）
          const deleted = await tx.unit.deleteMany({
            where: { id: BigInt(dto.id), version: dto.version },
          });
          if (deleted.count === 0) return { count: 0 };
          await this.opLog.log(
            {
              userId: BigInt(operator.sub),
              username: operator.username,
              module: LOG_MODULES.PRODUCT,
              action: LOG_ACTIONS.UNIT_DELETE,
              targetId: BigInt(dto.id),
              targetDesc: `单位 ${before.name}`,
              // 删除后行已不存在，审计只能靠日志留档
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
        // 并发兜底：删除瞬间有商品挂上该单位（FK Restrict），此处拿不到引用数，文案与批量删除的 fk 兜底同一句式
        fk: {
          code: ERR.PRODUCT.IN_USE,
          message: '删除瞬间有商品挂上了该单位，本次未删除，请刷新后重试',
        },
        context: 'unitDelete',
      },
    );
    if (result.count === 0) {
      const still = await this.prisma.unit.findUnique({
        where: { id: BigInt(dto.id) },
        select: { id: true, version: true },
      });
      // 与品牌一致：并发窗口内已被删也报 NOT_FOUND（非幂等口径，见头注）
      if (!still) throw new BizException(ERR.PRODUCT.UNIT_NOT_FOUND, '单位不存在或已被删除');
      metrics.inc('version_conflict_total', { domain: 'unit' });
      throw new BizException(
        ERR.PRODUCT.UNIT_VERSION_CONFLICT,
        '该单位已被他人修改，请刷新后重试',
        { currentVersion: still.version, expectedVersion: dto.version },
      );
    }
    return { success: true as const };
  }

  // 批量启停：只改 status 并把 version 自增（与行内启停同源），已处于目标状态的行不进 where，updated 计的是真实变化行数，重复提交不会漂 version。
  // 写、审计、幂等回填同事务（与 create/update/delete 同口径）：batchStatus 是不可逆动作，进程在写与审计之间被杀不能留下「改了但无痕」；
  // 回填进事务后，同键重放直接回放 {updated, skipped}，而不是落到 where status != 目标 命中 0 行、报「更新了 0 个」再补一条 count=0 的审计
  async batchStatus(
    dto: UnitBatchStatusDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<UnitBatchStatusResult> {
    const ids = dto.ids.map((n) => BigInt(n));
    return guardDb(
      () =>
        this.prisma.$transaction(async (tx) => {
          await applyStatementBudget(tx);
          // RETURNING 取真正变更的 id 再写审计：直接把 dto.ids 记进日志会让事后追责把没动过的行算到这次操作头上
          const rows = await tx.unit.updateManyAndReturn({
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
              ? await tx.unit.findMany({
                  where: { id: { in: rest.map((n) => BigInt(n)) } },
                  select: { id: true },
                })
              : [];
          const existingSet = new Set(existing.map((r) => Number(r.id)));
          const skipped: UnitBatchStatusResult['skipped'] = rest.map((id) => ({
            id,
            reason: existingSet.has(id) ? 'already' : 'missing',
          }));
          await this.opLog.log(
            {
              userId: BigInt(operator.sub),
              username: operator.username,
              module: LOG_MODULES.PRODUCT,
              action: LOG_ACTIONS.UNIT_BATCH_STATUS,
              targetDesc: `单位批量${UNIT_STATUS_NAMES[dto.status]}（${changedIds.length} 个）`,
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
          const result: UnitBatchStatusResult = { updated: changedIds.length, skipped };
          await completeIdempotency(tx, result);
          return result;
        }, businessTxOptions()),
      { context: 'unitBatchStatus' },
    );
  }

  // 批量删除（列表多选）：被商品引用的单位跳过并回报原因，其余照删；与单删的差别只在失败面——单删一条被引用就整次失败，批量必须部分成功（勾了 20 个里有 3 个在用，否则等于什么都没删）；不存在的行也进 skipped（批量口径允许重放），单删仍是 NOT_FOUND 非幂等（api.md「档案域写语义」）
  // 不变量：deleted + skipped.length === dto.ids.length —— 事务内锁读、锁不到的行补进 skipped（只靠 deleteMany 的 count，并发双删时会给出 {deleted:0, skipped:[]}，坑 170 的同款）
  async batchDelete(
    dto: UnitBatchIdsDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<UnitBatchDeleteResult> {
    const ids = dto.ids.map((id) => BigInt(id));
    const units = await this.prisma.unit.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true },
    });
    const nameOf = new Map(units.map((u) => [String(u.id), u.name]));
    // 引用预检一次 groupBy 拿回「哪些单位被商品引用」：用 groupBy 而非 distinct 的 findMany，后者慢在内存去重；只判有无，不再把个数写进文案
    const referenced = await this.prisma.product.groupBy({
      by: ['unitId'],
      where: { unitId: { in: ids } },
      _count: { _all: true },
    });
    const referencedIds = new Set(referenced.map((r) => String(r.unitId)));

    const skipped: UnitBatchDeleteResult['skipped'] = [];
    const deletable: bigint[] = [];
    for (const id of dto.ids) {
      const name = nameOf.get(String(id));
      if (name === undefined) {
        // 已被他人删除：批量里算跳过（带 #id 便于定位），不让整批失败
        skipped.push({ id, name: `#${id}`, reason: '不存在或已被删除' });
        continue;
      }
      if (referencedIds.has(String(id))) {
        skipped.push({ id, name, reason: '已被商品引用' });
        continue;
      }
      deletable.push(BigInt(id));
    }

    const attempted = dto.ids.length;
    let deleted = 0;
    let finalSkipped = skipped;

    if (deletable.length > 0) {
      // 真删了几行以 deleteMany 的 count 为准（Prisma 7 无 deleteManyAndReturn）：锁读在事务内、删除前按 id 升序 FOR NO KEY UPDATE。
      // 单位没有库存行要锁，锁序无环（商品域 inventories→products 的约束不适用），FK 取 FOR KEY SHARE 与 FOR NO KEY UPDATE 不冲突
      const outcome = await guardDb(
        () =>
          this.prisma.$transaction(async (tx) => {
            await applyStatementBudget(tx);
            const idList = Prisma.join(deletable.map((id) => Prisma.sql`${id}::bigint`));
            const locked = await tx.$queryRaw<Array<{ id: bigint; name: string }>>`
              SELECT id, name FROM units WHERE id IN (${idList}) ORDER BY id FOR NO KEY UPDATE
            `;
            const alive = new Set(locked.map((r) => String(r.id)));
            const vanished = deletable.filter((id) => !alive.has(String(id)));
            const allSkipped = [
              ...skipped,
              ...vanished.map((id) => ({ id: Number(id), name: `#${id}`, reason: '不存在或已被删除' })),
            ];
            let count = 0;
            if (locked.length > 0) {
              const result = await tx.unit.deleteMany({ where: { id: { in: locked.map((r) => r.id) } } });
              count = result.count;
            }
            // 审计与删除同事务（进程中断不会留下「删了但无痕」）：detail 带 attempted 才能核对 deleted + skipped = attempted；
            // candidates 的名字取自锁读行（行删后就查不到名字了）
            await this.opLog.log(
              {
                userId: BigInt(operator.sub),
                username: operator.username,
                module: LOG_MODULES.PRODUCT,
                action: LOG_ACTIONS.UNIT_BATCH_DELETE,
                targetDesc: `单位批量删除（${count} 个，跳过 ${allSkipped.length} 个）`,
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
            const result: UnitBatchDeleteResult = { deleted: count, skipped: allSkipped };
            await completeIdempotency(tx, result);
            return result;
          }, businessTxOptions()),
        {
          fk: {
            code: ERR.PRODUCT.IN_USE,
            message: '删除瞬间有商品挂上了引用，本次未删除任何单位，请刷新后重试',
          },
          context: 'unitBatchDelete',
        },
      );
      deleted = outcome.deleted;
      finalSkipped = outcome.skipped;
    } else {
      // 全部被跳过：没有状态变更，0 删除同样留痕（列表多选点一次删除必须能查到谁没删成）。
      // 包进事务：审计写不进去就不许报成功（opLog 内部会吞写库失败，0 写入重试成本为零）；回填同 commit
      const result: UnitBatchDeleteResult = { deleted: 0, skipped };
      await this.prisma.$transaction(async (tx) => {
        await this.opLog.log(
          {
            userId: BigInt(operator.sub),
            username: operator.username,
            module: LOG_MODULES.PRODUCT,
            action: LOG_ACTIONS.UNIT_BATCH_DELETE,
            targetDesc: `单位批量删除（0 个，跳过 ${skipped.length} 个）`,
            detail: { attempted, deleted: 0, candidates: [], skipped },
            ip,
          },
          { tx },
        );
        await completeIdempotency(tx, result);
      }, businessTxOptions());
    }

    return { deleted, skipped: finalSkipped };
  }

  // 返回全量（含停用，item 带 status），停用项由前端灰显禁选——与 brandOptions 同因：编辑已挂停用单位的商品时选项缺失会被表单 watcher 误清 unitId
  async options() {
    const rows = await this.prisma.unit.findMany({
      orderBy: { id: 'asc' },
      select: { id: true, name: true, status: true },
    });
    return {
      list: rows.map((r) => ({
        id: Number(r.id),
        name: r.name,
        status: r.status as UnitDto['status'],
      })),
    };
  }

  private toDto(r: {
    id: bigint;
    name: string;
    status: string;
    version: number;
    createdAt: Date;
  }): UnitDto {
    return {
      id: Number(r.id),
      name: r.name,
      status: r.status as UnitDto['status'],
      version: r.version,
      createdAt: formatDateTime(r.createdAt),
    };
  }
}
