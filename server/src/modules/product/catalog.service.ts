import { Injectable } from '@nestjs/common';
import {
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
} from '@butler/api-contracts';
import type {
  BrandDto,
  BrandListQuery,
  BrandSaveDto,
  UnitDto,
  UnitListQuery,
  UnitSaveDto,
} from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { formatDateTime } from '../../common/utils/date.js';
import { OperationLogService } from '../system/operation-log.service.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';

/**
 * 品牌/单位 CRUD（REQUIREMENTS 5.5）：
 * 名称唯一；被商品引用的删除拦截将在商品表落地后由商品存在性检查实现（规则 F2 预留）。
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
      orderBy: { id: 'asc' },
    });
    return { list: rows.map((r) => this.toBrandDto(r)) };
  }

  async brandCreate(dto: BrandSaveDto, operator: JwtUserPayload, ip: string) {
    await this.assertBrandNameFree(dto.name);
    const row = await this.prisma.brand.create({
      data: {
        name: dto.name,
        remark: dto.remark,
        creatorId: BigInt(operator.sub),
      },
    });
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
    const before = await this.prisma.brand.findUnique({ where: { id: BigInt(id) } });
    if (!before) throw new BizException(ERR.SYSTEM.ERROR, '品牌不存在');
    if (before.name !== dto.name) await this.assertBrandNameFree(dto.name);
    const row = await this.prisma.brand.update({
      where: { id: before.id },
      data: { name: dto.name, remark: dto.remark },
    });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.BRAND_UPDATE,
      targetId: row.id,
      targetDesc: `品牌 ${row.name}`,
      detail: { before: before.name, after: row.name },
      ip,
    });
    return this.toBrandDto(row);
  }

  async brandDelete(id: number, operator: JwtUserPayload, ip: string) {
    const row = await this.prisma.brand.findUnique({ where: { id: BigInt(id) } });
    if (!row) throw new BizException(ERR.SYSTEM.ERROR, '品牌不存在');
    // 规则 F2：被商品引用不可删（M2 商品表落地后接商品存在性检查）
    await this.prisma.brand.delete({ where: { id: row.id } });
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
    await this.assertUnitNameFree(dto.name);
    const maxSort = await this.prisma.unit.aggregate({ _max: { sortOrder: true } });
    const row = await this.prisma.unit.create({
      data: { name: dto.name, sortOrder: (maxSort._max.sortOrder ?? 0) + 1 },
    });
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
    const before = await this.prisma.unit.findUnique({ where: { id: BigInt(id) } });
    if (!before) throw new BizException(ERR.SYSTEM.ERROR, '单位不存在');
    if (before.name !== dto.name) await this.assertUnitNameFree(dto.name);
    const row = await this.prisma.unit.update({
      where: { id: before.id },
      data: { name: dto.name },
    });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.UNIT_UPDATE,
      targetId: row.id,
      targetDesc: `单位 ${row.name}`,
      detail: { before: before.name, after: row.name },
      ip,
    });
    return this.toUnitDto(row);
  }

  async unitDelete(id: number, operator: JwtUserPayload, ip: string) {
    const row = await this.prisma.unit.findUnique({ where: { id: BigInt(id) } });
    if (!row) throw new BizException(ERR.SYSTEM.ERROR, '单位不存在');
    // 规则 F2：被商品引用不可删（M2 商品表落地后接商品存在性检查）
    await this.prisma.unit.delete({ where: { id: row.id } });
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

  // ---------------- 私有 ----------------

  private async assertBrandNameFree(name: string) {
    const exists = await this.prisma.brand.findUnique({ where: { name }, select: { id: true } });
    if (exists) throw new BizException(ERR.PRODUCT.CODE_EXISTS, '品牌名称已存在');
  }

  private async assertUnitNameFree(name: string) {
    const exists = await this.prisma.unit.findUnique({ where: { name }, select: { id: true } });
    if (exists) throw new BizException(ERR.PRODUCT.CODE_EXISTS, '单位名称已存在');
  }

  private toBrandDto(r: { id: bigint; name: string; remark: string | null; createdAt: Date }): BrandDto {
    return {
      id: Number(r.id),
      name: r.name,
      remark: r.remark,
      createdAt: formatDateTime(r.createdAt),
    };
  }

  private toUnitDto(r: { id: bigint; name: string; sortOrder: number; createdAt: Date }): UnitDto {
    return {
      id: Number(r.id),
      name: r.name,
      sortOrder: r.sortOrder,
      createdAt: formatDateTime(r.createdAt),
    };
  }
}
