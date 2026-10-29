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
import { PrismaService } from '../../prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { guardDb } from '../../../common/prisma/guard-db.js';
import { formatDateTime } from '../../../common/utils/date.js';
import { escapeLikePattern } from '../../../common/utils/like-escape.js';
import { archiveKeywordWhere, refineNameConflict } from './master-data-name.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';

/**
 * 单位档案（REQUIREMENTS 5.5）：CRUD + 录商品表单选项。2026-10-25 从 master-data.service
 * 拆出（品牌 2026-10-24 先行拆至 MasterDataBrandService），master-data.service 至此退役，
 * 品牌/单位/分类三域 service 平级。展示序 = id 升序（sortOrder 已砍）：单位为短下拉，
 * 顺序不承载查找效率且无维护路径，max+1 追加 ≡ id 序。唯一性由 DB unique 索引兜底
 * （规则 B7）：前置查重仅是快路径提示，并发窗口内 P2002/P2025 由 guardDb 统一翻译为业务错误。
 *
 * 写语义与品牌对齐（2026-10-29，见 docs/conventions/api.md「档案域写语义」）：
 * 编辑/行内启停带 version CAS（整型 version 自增，禁 updated_at 当令牌，坑 74）；
 * 删除带可选 version（看到即删）；删除仍**不是**幂等语义（品牌幂等是历史例外，不外扩）。
 */
@Injectable()
export class MasterDataUnitService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
  ) {}

  async unitList(query: UnitListQuery) {
    // 搜索忽略大小写 + 转义 %/_：与品牌/分类共用 master-data-name.archiveKeywordWhere
    // （此前本处直接拼 keyword，搜 % 命中全表）。status 缺省 = 不过滤；
    // 前端「隐藏停用单位」复选框传 status=enabled（与品牌页同口径）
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
        ...this.toUnitDto(r),
        productCount: countOf.get(String(r.id)) ?? 0,
      })),
      total,
    };
  }

  // create 不收 status（契约层已拆成 UnitCreateDto）：新建恒为启用，
  // 此前共用 save schema 时传了 status 会被静默丢弃，契约与服务口径不一致
  async unitCreate(dto: UnitCreateDto, operator: JwtUserPayload, ip: string) {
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
    return this.toUnitDto(row);
  }

  async unitUpdate(dto: UnitUpdateDto, operator: JwtUserPayload, ip: string) {
    // id 只从 dto 取（2026-10-29）：此前签名是 (id, dto)，两个 id 靠调用点保证一致，
    // 传错就是「按 A 行校验、写 B 行」——现在没有第二个来源可供传错。
    // before 取改前快照：既供 opLog，也提前判存在（省一次 CAS 后的二义回查）
    // 不进事务也不会陈旧：CAS 命中说明 version 仍等于 dto.version，即这行在被读出之后
    // 没人推进过；冲突路径不写日志，用不到陈旧快照。
    // 改名不回填商品：单位名不进 products.search_text（见 product-data.ts 的方案 A 注释），
    // 商品侧只存 unit_id——别照品牌补「改名重算检索文本 / 为改名加锁」。
    const before = await this.prisma.unit.findUnique({
      where: { id: BigInt(dto.id) },
      select: { name: true, status: true },
    });
    if (!before) {
      throw new BizException(ERR.PRODUCT.UNIT_NOT_FOUND, '单位不存在或已被删除');
    }
    // 乐观锁 CAS（坑 74：禁把秒级 updated_at 当并发令牌，用整型 version）：
    // updateManyAndReturn 用复合 where（{id, version}），行匹配才写并把 version 自增，
    // 同一条语句把改后的行带回来（PG 的 RETURNING）。
    // 用「写+返」而不是「写+再查」：省一次往返，且拿到的必然是本次写的值——
    // 回读那两步之间可能被他人再改一次，日志的 after 就会记成别人的名字（回读窗口）。
    // 空数组二义：行已删（NOT_FOUND）或 version 陈旧（并发改动），随后回查区分。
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
    return this.toUnitDto(row);
  }

  // 请求体整体传入（2026-10-29）：id 与 version 永远同源（`UnitIdSchema{id, version?}`），
  // 拆成两个标量入参时签名读不出"这两个值来自同一个请求体"，也与 update 只收 dto 的口径分叉。
  async unitDelete(dto: UnitIdDto, operator: JwtUserPayload, ip: string) {
    // 先读一次（取 name/status 供审计、version 判「手上的删除意图是否已过期」，兼判存在性）。
    // 单位删除**不**照抄品牌幂等：单位单价低、误删可重建，口径与商品/客户/分类一致
    // （不存在 → NOT_FOUND）
    const before = await this.prisma.unit.findUnique({
      where: { id: BigInt(dto.id) },
      select: { name: true, status: true, version: true },
    });
    if (!before) throw new BizException(ERR.PRODUCT.UNIT_NOT_FOUND, '单位不存在或已被删除');

    // 版本先于引用（2026-10-29）：两条同时成立时先说「这条变了」——用户该做的是刷新看
    // 当下状态（行可能已被改名甚至被删），而不是先去改 7 个商品的单位。
    if (dto.version != null && before.version !== dto.version) {
      throw new BizException(
        ERR.PRODUCT.UNIT_VERSION_CONFLICT,
        '该单位已被他人修改，请刷新后重试',
      );
    }

    // 规则 D2：被商品引用不可删（商品表 M2 落地，应用层显式拦截给出可读文案）。
    // 快路径只判「有无引用」（findFirst 命中即停）；计数只在被拒时补一次，文案要说清
    // 「几个商品在用」并指向列表的「引用商品数」抽屉，否则用户不知道从哪下手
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

    // 乐观锁 + 并发兜底：带 version 时 CAS 删除（deleteMany where id+version）；
    // 计数为 0 再区分「并发已删」与「版本已变(冲突)」；FK Restrict 兜并发挂商品。
    const result = await guardDb(
      () =>
        this.prisma.unit.deleteMany({
          where: {
            id: BigInt(dto.id),
            ...(dto.version != null ? { version: dto.version } : {}),
          },
        }),
      {
        // 并发兜底：删除瞬间有商品挂上该单位（FK Restrict）。这里拿不到引用数（此刻
        // 才刚挂上），文案与批量删除的 fk 兜底同一句式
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
      // 与品牌不同：并发窗口内已被删也报 NOT_FOUND（非幂等口径，见头注）
      if (!still) throw new BizException(ERR.PRODUCT.UNIT_NOT_FOUND, '单位不存在或已被删除');
      throw new BizException(
        ERR.PRODUCT.UNIT_VERSION_CONFLICT,
        '该单位已被他人修改，请刷新后重试',
      );
    }

    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.UNIT_DELETE,
      targetId: BigInt(dto.id),
      targetDesc: `单位 ${before.name}`,
      // 删除后行已不存在，审计只能靠日志留档（此前漏记 detail）
      detail: { name: before.name, status: before.status },
      ip,
    });
    return { success: true as const };
  }

  // 引用明细（列表点「商品数」进抽屉）：单位不存在报 UNIT_NOT_FOUND 而不是空列表——
  // 抽屉静默空白比报错更难排查（与 brandUsage 同口径）
  async unitUsage(query: UnitUsageQuery): Promise<UnitUsageResult> {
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

  // 批量启停（列表多选）：只改单位行 status 并把 version 自增（行内启停同源），
  // 已处于目标状态的行不进 where → updated 计的是真实变化行数，重复提交不会漂 version
  async unitBatchStatus(dto: UnitBatchStatusDto, operator: JwtUserPayload, ip: string) {
    // 用 RETURNING 取**真正变更**的 id 再写审计：已处于目标状态的行不进 where，
    // 若把 dto.ids 直接记进日志，事后按日志追责/回放会把没动过的行也算到这次操作头上
    // （勾了 3 个只改了 2 个是最常见形态）。同一条语句返回，无额外往返。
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

  /**
   * 批量删除（列表多选）：被商品引用的单位跳过并回报原因，其余照删。
   * 与单删的差别只在失败面——单删一条被引用就整次失败，批量必须部分成功，
   * 否则"勾了 20 个里有 3 个在用"等于什么都没删。不存在的行也进 skipped
   * （批量口径允许重放），单删仍是 NOT_FOUND 非幂等（api.md「档案域写语义」）。
   */
  async unitBatchDelete(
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
    // 引用预检一次 groupBy 拿回「每个被引用的单位挂了多少个商品」：>0 即被引用。
    // 用 groupBy 而不是 distinct 的 findMany，是为了顺手把计数写进 skipped 的 reason——
    // 用户看提示就知道有几条商品在用，不必再开「引用商品数」抽屉自己数。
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

    // 真删了几行以 deleteMany 返回的 count 为准：事务内那次 findMany 只是"删除前还活着"，
    // 并发下另一路可能已经提交删除，本路会删 0 行（Prisma 7 没有 deleteManyAndReturn，
    // count 是唯一可信的真值）。candidates 记的是本次尝试删除的集合，并发时会多于 count，
    // 所以日志里叫 candidates 而不是 deletedIds——名字必须带上，行删了就再也查不到它叫什么。
    let deleted = 0;
    let candidates: Array<{ id: number; name: string }> = [];
    if (deletable.length > 0) {
      const outcome = await this.prisma.$transaction(async (tx) => {
        // 事务内复检：预检到删除的窗口里可能有商品挂上引用（应用层拦不住并发），
        // FK Restrict + guardDb 是最后防线，失败整批回滚
        const alive = await tx.unit.findMany({
          where: { id: { in: deletable } },
          select: { id: true },
        });
        const aliveIds = alive.map((r) => r.id);
        if (aliveIds.length === 0) return { count: 0, ids: [] as bigint[] };
        const { count } = await guardDb(
          () => tx.unit.deleteMany({ where: { id: { in: aliveIds } } }),
          {
            fk: {
              code: ERR.PRODUCT.IN_USE,
              message: '删除瞬间有商品挂上了引用，本次未删除任何单位，请刷新后重试',
            },
            context: 'unitBatchDelete',
          },
        );
        return { count, ids: aliveIds };
      });
      deleted = outcome.count;
      candidates = outcome.ids.map((id) => ({
        id: Number(id),
        name: nameOf.get(String(id)) ?? `#${id}`,
      }));
    }

    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.UNIT_BATCH_DELETE,
      targetDesc: `单位批量删除（${deleted} 个，跳过 ${skipped.length} 个）`,
      detail: { deleted, candidates, skipped },
      ip,
    });
    return { deleted, skipped };
  }

  // 返回全量（含停用，item 带 status），停用项由前端灰显禁选——与 brandOptions 同因：
  // 编辑已挂停用单位的商品时选项缺失会被表单 watcher 误清 unitId
  async unitOptions() {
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

  private toUnitDto(r: {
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
