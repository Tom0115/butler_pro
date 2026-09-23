import { Injectable } from '@nestjs/common';
import {
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
} from '@butler/api-contracts';
import type {
  BrandDto,
  BrandEnsureDto,
  BrandEnsureResult,
  BrandListQuery,
  BrandSaveDto,
  UnitDto,
  UnitListQuery,
  UnitSaveDto,
} from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { guardDb } from '../../common/prisma/guard-db.js';
import { isPrismaKnownError, PRISMA_CODES } from '../../common/prisma/prisma-codes.js';
import { formatDateTime } from '../../common/utils/date.js';
import { buildSearchText } from './search-text.js';
import { OperationLogService } from '../system/operation-log.service.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';

/**
 * 品牌/单位（REQUIREMENTS 5.5）：CRUD + 录商品表单的选项/随手建。
 * 唯一性由 DB unique 索引兜底（规则 B7）：前置查重仅是快路径提示，
 * 并发窗口内 P2002/P2025 由 guardDb 统一翻译为业务错误。
 */
@Injectable()
export class CatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
  ) {}

  // ---------------- 品牌 ----------------

  async brandList(query: BrandListQuery) {
    const rows = await this.prisma.brand.findMany({
      where: query.keyword ? { name: { contains: query.keyword } } : undefined,
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    });
    return { list: rows.map((r) => this.toBrandDto(r)) };
  }

  // 忽略大小写的重名快路径预检（DB unique 仅精确匹配，"Chint"/"chint"、"kg"/"KG" 能同时
  // 插入）；正确性兜底仍是 guardDb + 唯一索引（规则 B7），excludeId 供编辑时排除自身。
  // 撞到停用项给可行动文案——随手建入口看不到被过滤的停用项，报"已存在"会令人困惑
  private async assertNameAvailable(
    model: 'brand' | 'unit',
    label: string,
    name: string,
    excludeId?: bigint,
  ) {
    const where = {
      name: { equals: name, mode: 'insensitive' as const },
      ...(excludeId != null ? { id: { not: excludeId } } : {}),
    };
    const dup =
      model === 'brand'
        ? await this.prisma.brand.findFirst({ where, select: { name: true, status: true } })
        : await this.prisma.unit.findFirst({ where, select: { name: true, status: true } });
    if (dup) {
      throw new BizException(
        ERR.PRODUCT.CODE_EXISTS,
        dup.status === 'disabled'
          ? `${label}「${dup.name}」已停用，请先在${label}管理中启用后再使用`
          : `${label}名称已存在`,
      );
    }
  }

  async brandCreate(dto: BrandSaveDto, operator: JwtUserPayload, ip: string) {
    await this.assertNameAvailable('brand', '品牌', dto.name);
    const maxSort = await this.prisma.brand.aggregate({ _max: { sortOrder: true } });
    const row = await guardDb(
      () =>
        this.prisma.brand.create({
          data: {
            name: dto.name,
            remark: dto.remark,
            sortOrder: dto.sortOrder ?? (maxSort._max.sortOrder ?? 0) + 1,
            creatorId: BigInt(operator.sub),
          },
        }),
      { unique: { code: ERR.PRODUCT.CODE_EXISTS, message: '品牌名称已存在' }, context: 'brandCreate' },
    );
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

  async brandUpdate(id: number, dto: BrandSaveDto, operator: JwtUserPayload, ip: string) {
    await this.assertNameAvailable('brand', '品牌', dto.name, BigInt(id));
    const before = await this.prisma.brand.findUnique({ where: { id: BigInt(id) } });
    const nameChanged = !!before && before.name !== dto.name;

    // 品牌名是商品 search_text 的成分（5.4）：改名与全部引用商品的搜索重算必须在同一
    // 事务——任一失败整体回滚，杜绝"品牌已改新名、商品还搜旧名"的不一致窗口（不会自愈）
    const { row, rescored } = await this.prisma.$transaction(async (tx) => {
      const row = await guardDb(
        () =>
          tx.brand.update({
            where: { id: BigInt(id) },
            // status/sortOrder 缺省 = 不改动（停用/启用走行内开关，不强制全量提交）
            data: {
              name: dto.name,
              remark: dto.remark,
              sortOrder: dto.sortOrder,
              status: dto.status,
            },
          }),
        {
          unique: { code: ERR.PRODUCT.CODE_EXISTS, message: '品牌名称已存在' },
          notFound: { code: ERR.PRODUCT.BRAND_NOT_FOUND, message: '品牌不存在或已被删除' },
          context: 'brandUpdate',
        },
      );
      if (!nameChanged) return { row, rescored: 0 };
      const products = await tx.product.findMany({
        where: { brandId: BigInt(id) },
        select: { id: true, code: true, name: true, spec: true, aliases: true },
      });
      // updateMany：行被并发删除时静默跳过（已删商品无需重算），不让整个改名事务炸掉
      await Promise.all(
        products.map((p) =>
          tx.product.updateMany({
            where: { id: p.id },
            data: {
              searchText: buildSearchText({
                name: p.name,
                code: p.code,
                spec: p.spec,
                brandName: row.name,
                aliases: p.aliases ? p.aliases.split(',').filter(Boolean) : [],
              }),
            },
          }),
        ),
      );
      return { row, rescored: products.length };
    });

    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.BRAND_UPDATE,
      targetId: row.id,
      targetDesc: `品牌 ${row.name}`,
      detail: {
        before: before?.name ?? null,
        after: row.name,
        rescoredProducts: rescored,
        ...(before && before.status !== row.status
          ? { statusBefore: before.status, statusAfter: row.status }
          : {}),
      },
      ip,
    });
    return this.toBrandDto(row);
  }

  async brandDelete(id: number, operator: JwtUserPayload, ip: string) {
    // 规则 F2：被商品引用不可删（商品表 M2 落地，应用层显式拦截给出可读文案）
    const refCount = await this.prisma.product.count({ where: { brandId: BigInt(id) } });
    if (refCount > 0) {
      throw new BizException(
        ERR.PRODUCT.IN_USE,
        `该品牌已被 ${refCount} 个商品引用，无法删除`,
      );
    }
    const row = await guardDb(
      () => this.prisma.brand.delete({ where: { id: BigInt(id) } }),
      {
        notFound: { code: ERR.PRODUCT.BRAND_NOT_FOUND, message: '品牌不存在或已被删除' },
        // 并发兜底：删除瞬间有商品挂上该品牌（FK Restrict）
        fk: { code: ERR.PRODUCT.IN_USE, message: '该品牌正在被使用，无法删除' },
        context: 'brandDelete',
      },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.BRAND_DELETE,
      targetId: row.id,
      targetDesc: `品牌 ${row.name}`,
      ip,
    });
    return { success: true as const };
  }

  // ---------------- 单位 ----------------

  async unitList(query: UnitListQuery) {
    const rows = await this.prisma.unit.findMany({
      where: query.keyword ? { name: { contains: query.keyword } } : undefined,
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    });
    return { list: rows.map((r) => this.toUnitDto(r)) };
  }

  async unitCreate(dto: UnitSaveDto, operator: JwtUserPayload, ip: string) {
    await this.assertNameAvailable('unit', '单位', dto.name);
    const maxSort = await this.prisma.unit.aggregate({ _max: { sortOrder: true } });
    const row = await guardDb(
      () =>
        this.prisma.unit.create({
          data: { name: dto.name, sortOrder: (maxSort._max.sortOrder ?? 0) + 1 },
        }),
      { unique: { code: ERR.PRODUCT.CODE_EXISTS, message: '单位名称已存在' }, context: 'unitCreate' },
    );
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

  async unitUpdate(id: number, dto: UnitSaveDto, operator: JwtUserPayload, ip: string) {
    await this.assertNameAvailable('unit', '单位', dto.name, BigInt(id));
    const before = await this.prisma.unit.findUnique({ where: { id: BigInt(id) } });
    const row = await guardDb(
      () =>
        this.prisma.unit.update({
          where: { id: BigInt(id) },
          // status 缺省 = 不改动（停用/启用走行内开关）
          data: { name: dto.name, status: dto.status },
        }),
      {
        unique: { code: ERR.PRODUCT.CODE_EXISTS, message: '单位名称已存在' },
        notFound: { code: ERR.PRODUCT.UNIT_NOT_FOUND, message: '单位不存在或已被删除' },
        context: 'unitUpdate',
      },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.UNIT_UPDATE,
      targetId: row.id,
      targetDesc: `单位 ${row.name}`,
      detail: {
        before: before?.name ?? null,
        after: row.name,
        ...(before && before.status !== row.status
          ? { statusBefore: before.status, statusAfter: row.status }
          : {}),
      },
      ip,
    });
    return this.toUnitDto(row);
  }

  async unitDelete(id: number, operator: JwtUserPayload, ip: string) {
    // 规则 F2：被商品引用不可删（商品表 M2 落地，应用层显式拦截给出可读文案）
    const refCount = await this.prisma.product.count({ where: { unitId: BigInt(id) } });
    if (refCount > 0) {
      throw new BizException(
        ERR.PRODUCT.IN_USE,
        `该单位已被 ${refCount} 个商品引用，无法删除`,
      );
    }
    const row = await guardDb(
      () => this.prisma.unit.delete({ where: { id: BigInt(id) } }),
      {
        notFound: { code: ERR.PRODUCT.UNIT_NOT_FOUND, message: '单位不存在或已被删除' },
        // 并发兜底：删除瞬间有商品挂上该单位（FK Restrict）
        fk: { code: ERR.PRODUCT.IN_USE, message: '该单位正在被使用，无法删除' },
        context: 'unitDelete',
      },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.UNIT_DELETE,
      targetId: row.id,
      targetDesc: `单位 ${row.name}`,
      ip,
    });
    return { success: true as const };
  }

  // ---------------- 品牌 / 单位选项（录商品表单） ----------------

  // 返回全量（含停用，item 带 status）：停用品牌由前端灰显禁选——
  // 若此处过滤，编辑已挂停用品牌的商品时选项缺失会被表单误清 brandId。
  // 不设 take 上限：录商品表单一次拉全量本地过滤，设上限会让排在后面的品牌选不到也搜不到
  async brandOptions(keyword?: string) {
    const rows = await this.prisma.brand.findMany({
      where: keyword ? { name: { contains: keyword } } : undefined,
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true, status: true },
    });
    // BigInt → Number（BigInt 无法 JSON 序列化，契约 id 为 number）
    return {
      list: rows.map((r) => ({ id: Number(r.id), name: r.name, status: r.status })),
    };
  }

  /** 品牌联想随手建：已存在直接返回，不存在则新建并记日志（3.1）。查找忽略大小写防变体重档 */
  async brandEnsure(dto: BrandEnsureDto, operator: JwtUserPayload, ip: string): Promise<BrandEnsureResult> {
    const existing = await this.prisma.brand.findFirst({
      where: { name: { equals: dto.name, mode: 'insensitive' } },
    });
    if (existing) {
      if (existing.status === 'disabled') {
        throw new BizException(
          ERR.PRODUCT.BRAND_DISABLED,
          `品牌「${existing.name}」已停用，请先在品牌管理中启用后再使用`,
        );
      }
      return { id: Number(existing.id), name: existing.name, created: false };
    }
    try {
      const row = await this.prisma.brand.create({
        data: { name: dto.name, creatorId: BigInt(operator.sub) },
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
        const row = await this.prisma.brand.findFirstOrThrow({
          where: { name: { equals: dto.name, mode: 'insensitive' } },
          select: { id: true, name: true, status: true },
        });
        if (row.status === 'disabled') {
          throw new BizException(
            ERR.PRODUCT.BRAND_DISABLED,
            `品牌「${row.name}」已停用，请先在品牌管理中启用后再使用`,
          );
        }
        return { id: Number(row.id), name: row.name, created: false };
      }
      throw e;
    }
  }

  // 返回全量（含停用，item 带 status），停用项由前端灰显禁选——与 brandOptions 同因：
  // 编辑已挂停用单位的商品时选项缺失会被表单 watcher 误清 unitId
  async unitOptions() {
    const rows = await this.prisma.unit.findMany({
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true, status: true },
    });
    return {
      list: rows.map((r) => ({ id: Number(r.id), name: r.name, status: r.status })),
    };
  }

  // ---------------- 私有 ----------------

  private toBrandDto(r: {
    id: bigint;
    name: string;
    status: string;
    sortOrder: number;
    remark: string | null;
    createdAt: Date;
  }): BrandDto {
    return {
      id: Number(r.id),
      name: r.name,
      status: r.status as BrandDto['status'],
      sortOrder: r.sortOrder,
      remark: r.remark,
      createdAt: formatDateTime(r.createdAt),
    };
  }

  private toUnitDto(r: {
    id: bigint;
    name: string;
    status: string;
    sortOrder: number;
    createdAt: Date;
  }): UnitDto {
    return {
      id: Number(r.id),
      name: r.name,
      status: r.status as UnitDto['status'],
      sortOrder: r.sortOrder,
      createdAt: formatDateTime(r.createdAt),
    };
  }
}
