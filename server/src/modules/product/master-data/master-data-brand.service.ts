import { Injectable } from '@nestjs/common';
import { BRAND_STATUS, BRAND_STATUS_NAMES, ERR, LOG_ACTIONS, LOG_MODULES } from '@butler/api-contracts';
import type {
  BrandBatchDeleteResult,
  BrandBatchIdsDto,
  BrandBatchStatusDto,
  BrandDto,
  BrandEnsureDto,
  BrandEnsureResult,
  BrandIdDto,
  BrandListQuery,
  BrandMergeDto,
  BrandMergeResult,
  BrandSaveDto,
  BrandUpdateDto,
  BrandUsageQuery,
  BrandUsageResult,
} from '@butler/api-contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { guardDb } from '../../../common/prisma/guard-db.js';
import { isPrismaKnownError, PRISMA_CODES } from '../../../common/prisma/prisma-codes.js';
import { formatDateTime } from '../../../common/utils/date.js';
import { escapeLikePattern } from '../../../common/utils/like-escape.js';
import { buildBrandSearchText } from '../../../common/utils/search-text.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import { lockBrandReference } from '../brand/brand-reference.js';
import {
  disabledMessage,
  findMasterDataByName,
  refineNameConflict,
} from './master-data-name.js';

// 品牌检索 where（2026-10-30 拼音/首字母搜索）：品牌列表与下拉共用 searchToken
// （名称+全拼+首字母，统一小写空格分隔），而不是共享 archiveKeywordWhere——
// 单位/分类仍只按名称搜。OR name 保留兜底：回填未跑/旧行 token 为空时中文名仍可命中；
// 拼音与首字母只有 token 能命中，存量品牌需执行 db:backfill:brand-token。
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

/**
 * 品牌档案（2026-10-24 从 master-data.service 拆出）：CRUD + 录表单选项 + 联想随手建。
 * 忽略大小写的名匹配统一走 master-data-name.ts 原语（与单位预检/商品导入解析同一份实现）。
 * 品牌检索令牌 search_token 随建/改写入（方案 A，2026-10-28）——
 * 改名不再重算商品 search_text，读侧两段式（品牌先解析 brand_id，再回商品表单表收口）。
 * 业务不变式由 e2e brand-rules 看守（快照冻结 / 停用引用语义 / 删除双防线 / ensure 幂等）。
 */
@Injectable()
export class MasterDataBrandService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
  ) {}

  async brandList(query: BrandListQuery) {
    // 关键字走品牌专用 searchToken（名称+全拼+首字母）；状态筛选各自独立可缺省。
    // status 缺省 = 不过滤（管理视角默认看到停用档）；传值即按状态过滤。
    const where = {
      ...brandKeywordWhere(query.keyword),
      ...(query.status ? { status: query.status } : {}),
    };
    // 服务端分页（2026-10-28）：管理页会增长，按 page/pageSize 切片并回 total；
    // Promise.all 并行取当页 + 总数（两条独立查询，非交互事务，避免占锁）
    const [rows, total] = await Promise.all([
      this.prisma.brand.findMany({
        where,
        orderBy: { id: 'asc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        // 只取 DTO 用到的列（含乐观锁 version；表里 creator_id/updated_at 不拉）
        select: { id: true, name: true, status: true, remark: true, createdAt: true, version: true },
      }),
      this.prisma.brand.count({ where }),
    ]);
    // 引用商品数（引用可见性）：只对当页品牌做一次 groupBy 聚合，避免 N+1；
    // 未被任何商品引用的品牌不出现在结果里 → 记 0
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
        ...this.toBrandDto(r),
        productCount: countOf.get(r.id.toString()) ?? 0,
      })),
      total,
    };
  }

  // 品牌引用明细（列表点商品数进抽屉）：分页返回该品牌下商品；品牌不存在报 BRAND_NOT_FOUND
  async brandUsage(query: BrandUsageQuery): Promise<BrandUsageResult> {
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
        status: r.status as BrandUsageResult['list'][number]['status'],
      })),
      total,
    };
  }

  async brandCreate(dto: BrandSaveDto, operator: JwtUserPayload, ip: string) {
    const row = await guardDb(
      () =>
        this.prisma.brand.create({
          data: {
            name: dto.name,
            // 品牌检索令牌（方案 A）：名称+拼音全拼+首字母，读侧两段式用；与商品档案同源 expandTerm
            searchToken: buildBrandSearchText(dto.name),
            // 建档时空备注与不填等价，统一落 null（契约 nullableTextField 会把空串归一成 null）
            remark: dto.remark ?? null,
            creatorId: BigInt(operator.sub),
          },
        }),
      { unique: { code: ERR.PRODUCT.BRAND_EXISTS, message: '品牌名称已存在' }, context: 'brandCreate' },
    ).catch((e) => refineNameConflict(this.prisma, 'brand', '品牌', dto.name, e));
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.BRAND_CREATE,
      targetId: row.id,
      targetDesc: `品牌 ${row.name}`,
      ip,
    });
    return this.toBrandDto(row);
  }

  async brandUpdate(dto: BrandUpdateDto, operator: JwtUserPayload, ip: string) {
    // 方案 A（2026-10-28）：品牌检索信息已从 products.search_text 拆到 search_token，
    // 改名不再需要事务内重算全部引用商品的 search_text——只更新本行（含 searchToken）即可。
    // id 只从 dto 取（2026-10-29）：此前签名是 (id, dto)，两个 id 靠调用点保证一致。
    // before 取改前快照：既供 opLog，也用于判断 status/remark 是否真的变了。
    // status 缺省 = 不改动，remark undefined = 不改动、显式 null = 清空（与旧语义一致）。
    const before = await this.prisma.brand.findUnique({
      where: { id: BigInt(dto.id) },
      select: { name: true, status: true, remark: true, version: true },
    });
    if (!before) {
      throw new BizException(ERR.PRODUCT.BRAND_NOT_FOUND, '品牌不存在或已被删除');
    }
    // 乐观锁 CAS（坑 74：禁把秒级 updated_at 当并发令牌，用整型 version）：
    // updateManyAndReturn 用复合 where（{id, version}），命中才写、version 自增，
    // 并在同一条语句里把改后的行带回（PG 的 RETURNING）。
    // 用「写+返」而不是「写+再查」：省一次往返，且拿到的必然是本次写的值——
    // 回读那两步之间可能被他人再改一次，日志的 after 会记成别人的名字（回读窗口）。
    // 空数组二义：行已删（NOT_FOUND）或 version 陈旧（并发改动），随后回查区分。
    const rows = await guardDb(
      () =>
        this.prisma.brand.updateManyAndReturn({
          where: { id: BigInt(dto.id), version: dto.version },
          data: {
            name: dto.name,
            searchToken: buildBrandSearchText(dto.name),
            remark: dto.remark,
            status: dto.status,
            version: { increment: 1 },
          },
        }),
      {
        unique: { code: ERR.PRODUCT.BRAND_EXISTS, message: '品牌名称已存在' },
        context: 'brandUpdate',
      },
    ).catch((e) => refineNameConflict(this.prisma, 'brand', '品牌', dto.name, e, BigInt(dto.id)));

    const row = rows[0];
    if (!row) {
      // 空数组二义：行已被删（NOT_FOUND）或 version 与库内不一致（并发丢失更新）
      const exists = await this.prisma.brand.findUnique({
        where: { id: BigInt(dto.id) },
        select: { id: true },
      });
      if (!exists) throw new BizException(ERR.PRODUCT.BRAND_NOT_FOUND, '品牌不存在或已被删除');
      throw new BizException(
        ERR.PRODUCT.BRAND_VERSION_CONFLICT,
        '该品牌已被他人修改，请刷新后重试',
      );
    }

    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.BRAND_UPDATE,
      targetId: row.id,
      targetDesc: `品牌 ${row.name}`,
      detail: {
        before: before.name,
        after: row.name,
        ...(before.status !== row.status
          ? { statusBefore: before.status, statusAfter: row.status }
          : {}),
        // 备注改动可审计（此前漏记，P3 补齐）：null 表清空，undefined 不会出现在 row 上
        ...(before.remark !== row.remark
          ? { remarkBefore: before.remark, remarkAfter: row.remark }
          : {}),
      },
      ip,
    });
    return this.toBrandDto(row);
  }

  // 请求体整体传入（2026-10-29，与 brandUpdate/unitDelete 同一口径）：id 与 version
  // 永远同源（`BrandIdSchema{id, version?}`），拆成两个标量入参会让签名读不出这个事实。
  async brandDelete(dto: BrandIdDto, operator: JwtUserPayload, ip: string) {
    // 先读一次（取 name/status 供审计、version 判「手上的删除意图是否已过期」，兼判存在性）。
    // 不存在即幂等返回——删除是幂等语义：重复点/网络重试不应报错（P3）。
    const before = await this.prisma.brand.findUnique({
      where: { id: BigInt(dto.id) },
      select: { name: true, status: true, version: true },
    });
    if (!before) return { success: true as const };

    // 版本先于引用（2026-10-29，与 unitDelete 同口径）：两条同时成立时先说「这条变了」，
    // 用户该做的是刷新看当下状态（行可能已被改名甚至被删），而不是先改一堆商品的品牌。
    if (dto.version != null && before.version !== dto.version) {
      throw new BizException(
        ERR.PRODUCT.BRAND_VERSION_CONFLICT,
        '该品牌已被他人修改，请刷新后重试',
      );
    }

    // 规则 D2：被商品引用不可删。快路径只判「有无引用」（findFirst 命中即停），
    // 计数只在被拒时补一次——文案要说清「几个商品在用」并指向列表的「引用商品数」抽屉，
    // 否则用户不知道该改哪些商品。
    const referenced = await this.prisma.product.findFirst({
      where: { brandId: BigInt(dto.id) },
      select: { id: true },
    });
    if (referenced) {
      const refCount = await this.prisma.product.count({ where: { brandId: BigInt(dto.id) } });
      throw new BizException(
        ERR.PRODUCT.IN_USE,
        `该品牌已被 ${refCount} 个商品引用，无法删除（可在列表点「引用商品数」查看）`,
      );
    }

    // 乐观锁 + 并发兜底：带 version 时 CAS 删除（deleteMany where id+version）；
    // 计数为 0 再区分「并发已删(幂等)」与「版本已变(冲突)」；FK Restrict 兜并发挂商品。
    const result = await guardDb(
      () =>
        this.prisma.brand.deleteMany({
          where: {
            id: BigInt(dto.id),
            ...(dto.version != null ? { version: dto.version } : {}),
          },
        }),
      {
        // 并发兜底：删除瞬间有商品挂上该品牌（FK Restrict）。此刻拿不到引用数，
        // 文案与批量删除的 fk 兜底同一句式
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
        select: { id: true },
      });
      if (!still) return { success: true as const }; // 并发窗口内已被删 → 幂等成功
      throw new BizException(
        ERR.PRODUCT.BRAND_VERSION_CONFLICT,
        '该品牌已被他人修改，请刷新后重试',
      );
    }

    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.BRAND_DELETE,
      targetId: BigInt(dto.id),
      targetDesc: `品牌 ${before.name}`,
      detail: { name: before.name, status: before.status },
      ip,
    });
    return { success: true as const };
  }

  /**
   * 批量启停（列表多选）：只改状态确实需要变化的行（已是目标状态的行跳过），
   * 并在同一 updateMany 里 version 自增——让持有旧 version 的编辑请求随即失效
   * （与单条 update 的乐观锁语义一致）。这样 updated 是真实变更数，也避免对
   * 无变化行做无谓的 version/updated_at 抖动，误伤正在编辑的弹窗。
   * 停用只影响新建商品候选，历史商品引用不受影响（规则 D2）。
   */
  async brandBatchStatus(
    dto: BrandBatchStatusDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<{ updated: number }> {
    const ids = dto.ids.map((n) => BigInt(n));
    // RETURNING 取真正变更的 id 再写审计：已是目标状态的行不进 where，把 dto.ids 直接
    // 记进日志会让事后追责/回放把没动过的行也算到这次操作头上。同一条语句返回，无额外往返。
    const rows = await this.prisma.brand.updateManyAndReturn({
      where: { id: { in: ids }, status: { not: dto.status } },
      data: { status: dto.status, version: { increment: 1 } },
      select: { id: true },
    });
    const changedIds = rows.map((r) => Number(r.id));
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.BRAND_BATCH_STATUS,
      targetDesc: `品牌批量${BRAND_STATUS_NAMES[dto.status]}（${changedIds.length} 个）`,
      detail: { count: changedIds.length, status: dto.status, ids: changedIds },
      ip,
    });
    return { updated: changedIds.length };
  }

  /**
   * 批量删除：被商品引用的品牌跳过并回报原因，未引用的在一个事务里删除；
   * 并发挂商品导致的外键冲突由 guardDb 整批兜底（回滚为"本次未删除任何品牌"）。
   * 与单条删除的差别：批量不因个别品牌被引用而整批失败（列表多选场景要求部分成功）。
   */
  async brandBatchDelete(
    dto: BrandBatchIdsDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<BrandBatchDeleteResult> {
    const ids = dto.ids;
    const bigIds = ids.map((n) => BigInt(n));
    const [brands, referenced] = await Promise.all([
      this.prisma.brand.findMany({
        where: { id: { in: bigIds } },
        select: { id: true, name: true },
      }),
      // 引用预检用 groupBy：>0 即被引用，计数顺手写进 skipped 的 reason（distinct 只能回答
      // 「有没有」，用户还得自己开抽屉数几条）。
      this.prisma.product.groupBy({
        by: ['brandId'],
        where: { brandId: { in: bigIds } },
        _count: { _all: true },
      }),
    ]);
    const found = new Map(brands.map((b) => [b.id.toString(), b.name] as const));
    const refCountOf = new Map(referenced.map((r) => [r.brandId?.toString() ?? '', r._count._all]));

    const deletable: bigint[] = [];
    const skipped: BrandBatchDeleteResult['skipped'] = [];
    for (const id of ids) {
      const key = id.toString();
      const name = found.get(key);
      const refCount = refCountOf.get(key);
      if (name === undefined) {
        skipped.push({ id, name: `#${id}`, reason: '不存在或已被删除' });
      } else if (refCount) {
        skipped.push({ id, name, reason: `已被 ${refCount} 个商品引用` });
      } else {
        deletable.push(BigInt(id));
      }
    }

    // 真删了几行以 deleteMany 的 count 为准（同商品/单位批量删除口径）：事务内那次 findMany
    // 只是"删除前还活着"，并发下另一路先提交时本路会删 0 行。candidates 是本次尝试删除的集合，
    // 并发时会多于 count；名字必须落到日志里，品牌行删掉后名字就再也查不到了。
    let deleted = 0;
    let candidates: Array<{ id: number; name: string }> = [];
    if (deletable.length) {
      const outcome = await guardDb(
        () =>
          this.prisma.$transaction(async (tx) => {
            const alive = await tx.brand.findMany({
              where: { id: { in: deletable } },
              select: { id: true },
            });
            const targets = alive.map((a) => a.id);
            if (!targets.length) return { count: 0, ids: [] as bigint[] };
            const result = await tx.brand.deleteMany({ where: { id: { in: targets } } });
            return { count: result.count, ids: targets };
          }),
        {
          fk: {
            code: ERR.PRODUCT.IN_USE,
            message: '删除瞬间有商品挂上了引用，本次未删除任何品牌，请刷新后重试',
          },
          context: 'brandBatchDelete',
        },
      );
      deleted = outcome.count;
      candidates = outcome.ids.map((id) => ({
        id: Number(id),
        name: found.get(String(id)) ?? `#${id}`,
      }));
    }

    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.BRAND_BATCH_DELETE,
      targetDesc: `品牌批量删除（${deleted} 个，跳过 ${skipped.length} 个）`,
      detail: { deleted, candidates, skipped },
      ip,
    });
    return { deleted, skipped };
  }

  /**
   * 品牌合并（同义不同写法归一）：把源品牌下所有商品的 brand_id 改挂到目标品牌，再删源品牌。
   * 为什么需要：改名会撞 LOWER(name) 唯一索引（目标名已存在），删除会撞引用保护——合并是
   * 唯一能"消掉重复档案又不动商品归属"的操作。
   * 方案 A：品牌检索信息在 brand.search_token，商品 search_text 不含品牌 → 合并只需改
   * product.brand_id / 删 brand 行，无需重算 search_text。
   * 事务 + 源品牌 version CAS：改挂与删除原子完成，任一失败（含并发挂商品 FK Restrict）整体回滚，
   * 不会出现"商品已迁移、源品牌还在"或"源品牌已删、商品挂空 id"。
   */
  async brandMerge(
    dto: BrandMergeDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<BrandMergeResult> {
    if (dto.sourceId === dto.targetId) {
      throw new BizException(ERR.PRODUCT.BRAND_MERGE_SAME, '源品牌和目标品牌不能相同');
    }
    const [source, target] = await Promise.all([
      this.prisma.brand.findUnique({
        where: { id: BigInt(dto.sourceId) },
        select: { id: true, name: true },
      }),
      this.prisma.brand.findUnique({
        where: { id: BigInt(dto.targetId) },
        select: { id: true, name: true, status: true },
      }),
    ]);
    if (!source) throw new BizException(ERR.PRODUCT.BRAND_NOT_FOUND, '源品牌不存在或已被删除');
    if (!target) throw new BizException(ERR.PRODUCT.BRAND_NOT_FOUND, '目标品牌不存在或已被删除');

    const merged = await guardDb(
      () =>
        this.prisma.$transaction(async (tx) => {
          // P2：目标品牌的存在/启用在事务内用 FOR SHARE 锁复检——事务外的快速检查只用于
          // 友好提示，挡不住「检查后被并发删除/停用」的窗口；锁内读到 null/停用即抛错回滚。
          // 锁目标行同时与 brandUpdate（FOR UPDATE）互斥，避免商品并入一个正在改名的档案。
          const lockedTarget = await lockBrandReference(tx, target.id);
          if (!lockedTarget) {
            throw new BizException(ERR.PRODUCT.BRAND_NOT_FOUND, '目标品牌不存在或已被删除');
          }
          if (lockedTarget.status === BRAND_STATUS.DISABLED) {
            throw new BizException(
              ERR.PRODUCT.BRAND_DISABLED,
              '目标品牌已停用，请先启用后再合并',
            );
          }
          const moved = await tx.product.updateMany({
            where: { brandId: source.id },
            // version 自增（2026-10-31）：合并搬商品也是"别人开着的编辑表单里的参考数据变了"，
            // 不涨版本的话旧表单保存会以自己的品牌/名字把这次迁移静默写回去
            data: { brandId: target.id, version: { increment: 1 } },
          });
          const del = await tx.brand.deleteMany({
            where: { id: source.id, version: dto.sourceVersion },
          });
          if (del.count === 0) {
            // 版本 CAS 落空二义：被并发删除（NOT_FOUND）或版本陈旧（冲突）。
            // 抛错即回滚上面的商品迁移，避免半成品状态。
            const still = await tx.brand.findUnique({
              where: { id: source.id },
              select: { id: true },
            });
            if (!still) throw new BizException(ERR.PRODUCT.BRAND_NOT_FOUND, '源品牌不存在或已被删除');
            throw new BizException(
              ERR.PRODUCT.BRAND_VERSION_CONFLICT,
              '源品牌已被他人修改，请刷新后重试',
            );
          }
          return { movedProducts: moved.count, targetName: lockedTarget.name };
        }),
      {
        fk: {
          code: ERR.PRODUCT.IN_USE,
          message: '合并时该品牌被新商品引用，本次未合并，商品归属未变，请刷新后重试',
        },
        context: 'brandMerge',
      },
    );
    const { movedProducts, targetName } = merged;

    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.BRAND_MERGE,
      targetId: target.id,
      targetDesc: `品牌合并 ${source.name} → ${targetName}`,
      detail: {
        sourceId: Number(source.id),
        sourceName: source.name,
        targetId: Number(target.id),
        targetName,
        movedProducts,
      },
      ip,
    });
    return {
      sourceId: Number(source.id),
      targetId: Number(target.id),
      movedProducts,
    };
  }

  // 返回全量（含停用，item 带 status）：停用品牌由前端灰显禁选——
  // 若此处过滤，编辑已挂停用品牌的商品时选项缺失会被表单误清 brandId。
  // 不设 take 上限：录商品表单一次拉全量本地过滤，设上限会让排在后面的品牌选不到也搜不到。
  // 关键字走品牌专用 searchToken（名称+全拼+首字母），并回传 searchToken 供前端本地 filter。
  async brandOptions(keyword?: string) {
    const rows = await this.prisma.brand.findMany({
      where: brandKeywordWhere(keyword),
      orderBy: { id: 'asc' },
      select: { id: true, name: true, status: true, searchToken: true },
    });
    // BigInt → Number（BigInt 无法 JSON 序列化，契约 id 为 number）；status 收窄成域枚举，
    // 避免把 Prisma 的 string 当域值外传（契约是 z.enum，越界值应在服务端就炸而不是漏到前端）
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
  async brandEnsure(dto: BrandEnsureDto, operator: JwtUserPayload, ip: string): Promise<BrandEnsureResult> {
    const existing = await findMasterDataByName(this.prisma, 'brand', dto.name);
    if (existing) {
      this.assertBrandEnabled(existing);
      return { id: Number(existing.id), name: existing.name, created: false };
    }
    try {
      const row = await this.prisma.brand.create({
        data: { name: dto.name, searchToken: buildBrandSearchText(dto.name), creatorId: BigInt(operator.sub) },
        select: { id: true, name: true },
      });
      await this.opLog.log({
        userId: BigInt(operator.sub),
        username: operator.username,
        module: LOG_MODULES.PRODUCT,
        action: LOG_ACTIONS.BRAND_ENSURE,
        targetId: row.id,
        targetDesc: `品牌 ${row.name}（随手建）`,
        ip,
      });
      return { id: Number(row.id), name: row.name, created: true };
    } catch (e) {
      // 并发窗口内另一请求先建：P2002 → 回读已有行（唯一性仍由 DB 唯一索引兜底）。
      // 回读后同样复检停用——极小竞态下也不能把停用品牌挂到新商品上
      if (isPrismaKnownError(e, PRISMA_CODES.UNIQUE)) {
        const row = await findMasterDataByName(this.prisma, 'brand', dto.name);
        if (row) {
          this.assertBrandEnabled(row);
          return { id: Number(row.id), name: row.name, created: false };
        }
      }
      throw e;
    }
  }

  // 停用品牌不得作新引用（e2e brand-rules 看守）：ensure 主路径与 P2002 回读竞态窗口
  // 共用同一判定与文案，防两处漂移出不同语义；文案单源在 master-data-name.ts 的 disabledMessage
  private assertBrandEnabled(row: { name: string; status: string }) {
    if (row.status === BRAND_STATUS.DISABLED) {
      throw new BizException(ERR.PRODUCT.BRAND_DISABLED, disabledMessage('品牌', row.name));
    }
  }

  private toBrandDto(r: {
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
