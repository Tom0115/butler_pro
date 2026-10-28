import { Injectable } from '@nestjs/common';
import { BRAND_STATUS, ERR, LOG_ACTIONS, LOG_MODULES } from '@butler/api-contracts';
import type {
  BrandDto,
  BrandEnsureDto,
  BrandEnsureResult,
  BrandListQuery,
  BrandSaveDto,
  BrandUpdateDto,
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
import { disabledMessage, findMasterDataByName, refineNameConflict } from './master-data-name.js';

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
    const where = query.keyword
      ? // 搜索忽略大小写：与查重口径一致（Chint 搜得到 chint）。关键字转义 %/_/\\
        // （否则输入一个 % 命中全部）；Prisma 的 contains 生成 ILIKE，反斜杠即默认转义符
        { name: { contains: escapeLikePattern(query.keyword), mode: 'insensitive' as const } }
      : undefined;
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
    return { list: rows.map((r) => this.toBrandDto(r)), total };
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

  async brandUpdate(id: number, dto: BrandUpdateDto, operator: JwtUserPayload, ip: string) {
    // 方案 A（2026-10-28）：品牌检索信息已从 products.search_text 拆到 search_token，
    // 改名不再需要事务内重算全部引用商品的 search_text——只更新本行（含 searchToken）即可。
    // before 取改前快照：既供 opLog，也含 version 供 CAS 期待值校验。
    // status 缺省 = 不改动，remark undefined = 不改动、显式 null = 清空（与旧语义一致）。
    const before = await this.prisma.brand.findUnique({
      where: { id: BigInt(id) },
      select: { name: true, status: true, remark: true, version: true },
    });
    if (!before) {
      throw new BizException(ERR.PRODUCT.BRAND_NOT_FOUND, '品牌不存在或已被删除');
    }
    // 乐观锁 CAS（坑 74：禁把秒级 updated_at 当并发令牌，用整型 version）：
    // updateMany 支持复合 where（{id, version}），行匹配才写并把 version 自增；
    // count=0 说明行已删或 version 陈旧（并发改动），随后回查区分两种语义。
    const result = await guardDb(
      () =>
        this.prisma.brand.updateMany({
          where: { id: BigInt(id), version: dto.version },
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
    ).catch((e) => refineNameConflict(this.prisma, 'brand', '品牌', dto.name, e, BigInt(id)));

    if (result.count === 0) {
      // count=0 二义：行已被删（NOT_FOUND）或 version 与库内不一致（并发丢失更新）
      const exists = await this.prisma.brand.findUnique({
        where: { id: BigInt(id) },
        select: { id: true },
      });
      if (!exists) throw new BizException(ERR.PRODUCT.BRAND_NOT_FOUND, '品牌不存在或已被删除');
      throw new BizException(
        ERR.PRODUCT.BRAND_VERSION_CONFLICT,
        '该品牌已被他人修改，请刷新后重试',
      );
    }

    // 回读写入后的最新行（含自增后的 version）供 DTO 与日志
    const row = await this.prisma.brand.findUnique({ where: { id: BigInt(id) } });
    if (!row) throw new BizException(ERR.PRODUCT.BRAND_NOT_FOUND, '品牌不存在或已被删除');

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

  async brandDelete(
    id: number,
    version: number | undefined,
    operator: JwtUserPayload,
    ip: string,
  ) {
    // 先读一次（取 name/status 供审计，兼判存在性）。不存在即幂等返回——
    // 删除是幂等语义：重复点/网络重试不应报错（P3）。
    const before = await this.prisma.brand.findUnique({
      where: { id: BigInt(id) },
      select: { name: true, status: true },
    });
    if (!before) return { success: true as const };

    // 规则 D2：被商品引用不可删。只判「有无引用」（findFirst 命中即停），
    // 不做全量 count——count 仅用于文案，大品牌无谓扫全部引用行（P1）。
    const referenced = await this.prisma.product.findFirst({
      where: { brandId: BigInt(id) },
      select: { id: true },
    });
    if (referenced) {
      throw new BizException(ERR.PRODUCT.IN_USE, '该品牌已被商品引用，无法删除');
    }

    // 乐观锁 + 并发兜底：带 version 时 CAS 删除（deleteMany where id+version）；
    // 计数为 0 再区分「并发已删(幂等)」与「版本已变(冲突)」；FK Restrict 兜并发挂商品。
    const result = await guardDb(
      () =>
        this.prisma.brand.deleteMany({
          where: { id: BigInt(id), ...(version != null ? { version } : {}) },
        }),
      {
        // 并发兜底：删除瞬间有商品挂上该品牌（FK Restrict）
        fk: { code: ERR.PRODUCT.IN_USE, message: '该品牌正在被使用，无法删除' },
        context: 'brandDelete',
      },
    );
    if (result.count === 0) {
      const still = await this.prisma.brand.findUnique({
        where: { id: BigInt(id) },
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
      targetId: BigInt(id),
      targetDesc: `品牌 ${before.name}`,
      detail: { name: before.name, status: before.status },
      ip,
    });
    return { success: true as const };
  }

  // 返回全量（含停用，item 带 status）：停用品牌由前端灰显禁选——
  // 若此处过滤，编辑已挂停用品牌的商品时选项缺失会被表单误清 brandId。
  // 不设 take 上限：录商品表单一次拉全量本地过滤，设上限会让排在后面的品牌选不到也搜不到
  async brandOptions(keyword?: string) {
    const rows = await this.prisma.brand.findMany({
      // 搜索忽略大小写：与 brandList/查重同一口径，关键字同样转义 %/_/\\
      where: keyword
        ? { name: { contains: escapeLikePattern(keyword), mode: 'insensitive' } }
        : undefined,
      orderBy: { id: 'asc' },
      select: { id: true, name: true, status: true },
    });
    // BigInt → Number（BigInt 无法 JSON 序列化，契约 id 为 number）；status 收窄成域枚举，
    // 避免把 Prisma 的 string 当域值外传（契约是 z.enum，越界值应在服务端就炸而不是漏到前端）
    return {
      list: rows.map((r) => ({
        id: Number(r.id),
        name: r.name,
        status: r.status as BrandDto['status'],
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
