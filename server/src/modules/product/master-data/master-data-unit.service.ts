import { Injectable } from '@nestjs/common';
import { ERR, LOG_ACTIONS, LOG_MODULES, UNIT_STATUS_NAMES } from '@butler/api-contracts';
import type {
  UnitBatchDeleteResult,
  UnitBatchIdsDto,
  UnitBatchStatusDto,
  UnitCreateDto,
  UnitDto,
  UnitIdDto,
  UnitListQuery,
  UnitUpdateDto,
  UnitUsageQuery,
  UnitUsageResult,
} from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { guardDb } from '../../../common/prisma/guard-db.js';
import { formatDateTime } from '../../../common/utils/date.js';
import { escapeLikePattern } from '../../../common/utils/like-escape.js';
import { archiveKeywordWhere, refineNameConflict } from './master-data-name.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import { applyStatementBudget, businessTxOptions } from '../../../common/db/statement-budget.js';

// 单位档案（5.5）：CRUD + 录商品表单选项；展示序 = id 升序（sortOrder 已砍，短下拉不承载查找效率）；唯一性由 DB unique 兜底（B7，前置查重只是快路径，P2002/P2025 由 guardDb 翻译）。写语义与品牌对齐：编辑/行内启停带 version CAS（禁 updated_at 当令牌，坑 74），删除带 version（必填），删除不是幂等语义——不存在即 NOT_FOUND，与品牌/分类/商品同口径。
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
    const [rows, total] = await Promise.all([
      this.prisma.unit.findMany({
        where,
        orderBy: { id: 'asc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        // 只取 DTO 用到的列（不取 updated_at 等；units 表**没有** creator_id，那是 brands 的——别照品牌补）
        select: { id: true, name: true, status: true, version: true, createdAt: true },
      }),
      this.prisma.unit.count({ where }),
    ]);
    // 引用商品数一次 groupBy 取回（本页 ≤100 行）：逐行 count 会变 N+1 次往返
    const ids = rows.map((r) => r.id);
    const counts =
      ids.length === 0
        ? []
        : await this.prisma.product.groupBy({
            by: ['unitId'],
            where: { unitId: { in: ids } },
            _count: { _all: true },
          });
    const countOf = new Map(counts.map((c) => [String(c.unitId), c._count._all]));
    return {
      list: rows.map((r) => ({
        ...this.toDto(r),
        productCount: countOf.get(String(r.id)) ?? 0,
      })),
      total,
    };
  }

  // create 不收 status（契约已拆 UnitCreateDto）：新建恒为启用；共用 save schema 时传了 status 会被静默丢弃
  async create(dto: UnitCreateDto, operator: JwtUserPayload, ip: string) {
    const row = await guardDb(
      () =>
        this.prisma.unit.create({
          data: { name: dto.name },
        }),
      { unique: { code: ERR.PRODUCT.UNIT_EXISTS, message: '单位名称已存在' }, context: 'unitCreate' },
    ).catch((e) => refineNameConflict(this.prisma, 'unit', '单位', dto.name, e));
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.UNIT_CREATE,
      targetId: row.id,
      targetDesc: `单位 ${row.name}`,
      ip,
    });
    return this.toDto(row);
  }

  async update(dto: UnitUpdateDto, operator: JwtUserPayload, ip: string) {
    // id 只从 dto 取（旧签名 (id, dto) 两个来源靠调用点保证一致，传错就是「按 A 行校验、写 B 行」）；before 快照既供 opLog，也提前判存在省一次 CAS 后回查，不进事务也不陈旧（CAS 命中说明 version 未变、冲突路径不写日志）；改名不回填商品——单位名不进 search_text，商品侧只存 unit_id，别照品牌补重算/加锁
    const before = await this.prisma.unit.findUnique({
      where: { id: BigInt(dto.id) },
      select: { name: true, status: true },
    });
    if (!before) {
      throw new BizException(ERR.PRODUCT.UNIT_NOT_FOUND, '单位不存在或已被删除');
    }
    // 乐观锁 CAS：updateManyAndReturn 用复合 where{id,version} 同语句写+返（PG RETURNING），省往返且避开「回读窗口记成别人名字」；空数组再回查区分 NOT_FOUND 与版本冲突（坑 74：禁把秒级 updated_at 当令牌）
    const rows = await guardDb(
      () =>
        this.prisma.unit.updateManyAndReturn({
          where: { id: BigInt(dto.id), version: dto.version },
          // status 缺省 = 不改动（停用/启用走行内开关）
          data: { name: dto.name, status: dto.status, version: { increment: 1 } },
        }),
      {
        unique: { code: ERR.PRODUCT.UNIT_EXISTS, message: '单位名称已存在' },
        context: 'unitUpdate',
      },
    ).catch((e) => refineNameConflict(this.prisma, 'unit', '单位', dto.name, e, BigInt(dto.id)));

    const row = rows[0];
    if (!row) {
      // 空数组二义：行已被删（NOT_FOUND）或 version 与库内不一致（并发丢失更新）
      const exists = await this.prisma.unit.findUnique({
        where: { id: BigInt(dto.id) },
        select: { id: true },
      });
      if (!exists) throw new BizException(ERR.PRODUCT.UNIT_NOT_FOUND, '单位不存在或已被删除');
      throw new BizException(
        ERR.PRODUCT.UNIT_VERSION_CONFLICT,
        '该单位已被他人修改，请刷新后重试',
      );
    }

    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.UNIT_UPDATE,
      targetId: row.id,
      targetDesc: `单位 ${row.name}`,
      detail: {
        before: before.name,
        after: row.name,
        ...(before.status !== row.status
          ? { statusBefore: before.status, statusAfter: row.status }
          : {}),
      },
      ip,
    });
    return this.toDto(row);
  }

  // 请求体整体传入：id 与 version 永远同源于 UnitIdSchema，拆成两个标量时签名读不出「来自同一个请求体」，也与 update 只收 dto 的口径分叉
  async delete(dto: UnitIdDto, operator: JwtUserPayload, ip: string) {
    // 先读一次：取 name/status 供审计、version 判删除意图是否过期，兼判存在性；单位删除与品牌/分类/商品同口径——不存在即 NOT_FOUND（没有幂等例外）
    const before = await this.prisma.unit.findUnique({
      where: { id: BigInt(dto.id) },
      select: { name: true, status: true, version: true },
    });
    if (!before) throw new BizException(ERR.PRODUCT.UNIT_NOT_FOUND, '单位不存在或已被删除');

    // 版本先于引用检查：两条同时成立先说「这条变了」——用户该刷新看当下状态，而不是先去改 7 个商品的单位
    if (before.version !== dto.version) {
      throw new BizException(
        ERR.PRODUCT.UNIT_VERSION_CONFLICT,
        '该单位已被他人修改，请刷新后重试',
      );
    }

    // 规则 D2：被商品引用不可删（应用层显式拦截给出可读文案）；快路径 findFirst 命中即停，计数只在被拒时补一次，文案要说清几个商品在用并指向引用商品数抽屉
    const referenced = await this.prisma.product.findFirst({
      where: { unitId: BigInt(dto.id) },
      select: { id: true },
    });
    if (referenced) {
      const refCount = await this.prisma.product.count({ where: { unitId: BigInt(dto.id) } });
      throw new BizException(
        ERR.PRODUCT.IN_USE,
        `该单位已被 ${refCount} 个商品引用，无法删除（可在列表点「引用商品数」查看）`,
      );
    }

    // 乐观锁 + 并发兜底 + 审计同事务：CAS 删除（deleteMany where id+version，version 必填——契约层已不允许缺省，坑 138），
    // 删除与 operation_logs 一起提交（进程中断不会留下「删了但无痕」，与商品删除同口径）；
    // count=0 再区分「并发已删（NOT_FOUND）」与「版本已变（冲突）」，FK Restrict 兜并发挂商品
    const result = await guardDb(
      () =>
        this.prisma.$transaction(async (tx) => {
          await applyStatementBudget(tx);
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
        select: { id: true },
      });
      // 与品牌一致：并发窗口内已被删也报 NOT_FOUND（非幂等口径，见头注）
      if (!still) throw new BizException(ERR.PRODUCT.UNIT_NOT_FOUND, '单位不存在或已被删除');
      throw new BizException(
        ERR.PRODUCT.UNIT_VERSION_CONFLICT,
        '该单位已被他人修改，请刷新后重试',
      );
    }
    return { success: true as const };
  }

  // 引用明细（列表点商品数进抽屉）：单位不存在报 UNIT_NOT_FOUND 而不是空列表——抽屉静默空白比报错更难排查（与 brandUsage 同口径）
  async usage(query: UnitUsageQuery): Promise<UnitUsageResult> {
    const unit = await this.prisma.unit.findUnique({
      where: { id: BigInt(query.id) },
      select: { id: true },
    });
    if (!unit) throw new BizException(ERR.PRODUCT.UNIT_NOT_FOUND, '单位不存在或已被删除');

    // 关键字同时匹编码与名称；两处都走 escapeLikePattern，否则搜 % 命中全部（坑 129 的读侧同款）
    const keyword = query.keyword;
    const where = {
      unitId: BigInt(query.id),
      ...(keyword
        ? {
            OR: [
              { name: { contains: escapeLikePattern(keyword), mode: 'insensitive' as const } },
              { code: { contains: escapeLikePattern(keyword), mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.product.findMany({
        where,
        orderBy: { id: 'asc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        select: { id: true, code: true, name: true, spec: true, status: true },
      }),
      this.prisma.product.count({ where }),
    ]);
    return {
      list: rows.map((r) => ({
        id: Number(r.id),
        code: r.code,
        name: r.name,
        spec: r.spec,
        status: r.status as UnitUsageResult['list'][number]['status'],
      })),
      total,
    };
  }

  // 批量启停：只改 status 并把 version 自增（与行内启停同源），已处于目标状态的行不进 where，updated 计的是真实变化行数，重复提交不会漂 version
  async batchStatus(dto: UnitBatchStatusDto, operator: JwtUserPayload, ip: string) {
    // 用 RETURNING 取真正变更的 id 再写审计：直接把 dto.ids 记进日志会让事后追责/回放把没动过的行算到这次操作头上（勾了 3 个只改 2 个是常见形态）；同语句返回，无额外往返
    const rows = await this.prisma.unit.updateManyAndReturn({
      where: { id: { in: dto.ids.map((id) => BigInt(id)) }, status: { not: dto.status } },
      data: { status: dto.status, version: { increment: 1 } },
      select: { id: true },
    });
    const changedIds = rows.map((r) => Number(r.id));
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.UNIT_BATCH_STATUS,
      targetDesc: `单位批量${UNIT_STATUS_NAMES[dto.status]}（${changedIds.length} 个）`,
      detail: { count: changedIds.length, status: dto.status, ids: changedIds },
      ip,
    });
    return { updated: changedIds.length };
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
    // 引用预检一次 groupBy 拿回每个被引用单位挂了多少商品：用 groupBy 而非 distinct 的 findMany，是为了顺手把计数写进 skipped 的 reason，用户不必再开抽屉数
    const referenced = await this.prisma.product.groupBy({
      by: ['unitId'],
      where: { unitId: { in: ids } },
      _count: { _all: true },
    });
    const refCountOf = new Map(referenced.map((r) => [String(r.unitId), r._count._all]));

    const skipped: UnitBatchDeleteResult['skipped'] = [];
    const deletable: bigint[] = [];
    for (const id of dto.ids) {
      const name = nameOf.get(String(id));
      if (name === undefined) {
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
            return { count, skipped: allSkipped };
          }, businessTxOptions()),
        {
          fk: {
            code: ERR.PRODUCT.IN_USE,
            message: '删除瞬间有商品挂上了引用，本次未删除任何单位，请刷新后重试',
          },
          context: 'unitBatchDelete',
        },
      );
      deleted = outcome.count;
      finalSkipped = outcome.skipped;
    } else {
      // 全部被跳过：没有状态变更，0 删除同样留痕（列表多选点一次删除必须能查到谁没删成）
      await this.opLog.log({
        userId: BigInt(operator.sub),
        username: operator.username,
        module: LOG_MODULES.PRODUCT,
        action: LOG_ACTIONS.UNIT_BATCH_DELETE,
        targetDesc: `单位批量删除（0 个，跳过 ${skipped.length} 个）`,
        detail: { attempted, deleted: 0, candidates: [], skipped },
        ip,
      });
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
