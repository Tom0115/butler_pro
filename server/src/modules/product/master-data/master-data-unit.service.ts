import { Injectable } from '@nestjs/common';
import {
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
} from '@butler/api-contracts';
import type {
  UnitDto,
  UnitListQuery,
  UnitSaveDto,
} from '@butler/api-contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { guardDb } from '../../../common/prisma/guard-db.js';
import { formatDateTime } from '../../../common/utils/date.js';
import { refineNameConflict } from './master-data-name.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';

/**
 * 单位档案（REQUIREMENTS 5.5）：CRUD + 录商品表单选项。2026-10-25 从 master-data.service
 * 拆出（品牌 2026-10-24 先行拆至 MasterDataBrandService），master-data.service 至此退役，
 * 品牌/单位/分类三域 service 平级。展示序 = id 升序（sortOrder 已砍）：单位为短下拉，
 * 顺序不承载查找效率且无维护路径，max+1 追加 ≡ id 序。唯一性由 DB unique 索引兜底
 * （规则 B7）：前置查重仅是快路径提示，并发窗口内 P2002/P2025 由 guardDb 统一翻译为业务错误。
 */
@Injectable()
export class MasterDataUnitService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
  ) {}

  async unitList(query: UnitListQuery) {
    const rows = await this.prisma.unit.findMany({
      // 搜索忽略大小写：与查重口径一致（kg 搜得到 KG）
      where: query.keyword ? { name: { contains: query.keyword, mode: 'insensitive' } } : undefined,
      orderBy: { id: 'asc' },
      // 只取 DTO 用到的列（表里还有 creator_id/updated_at 等）
      select: { id: true, name: true, status: true, createdAt: true },
    });
    return { list: rows.map((r) => this.toUnitDto(r)) };
  }

  async unitCreate(dto: UnitSaveDto, operator: JwtUserPayload, ip: string) {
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

  async unitUpdate(id: number, dto: UnitSaveDto, operator: JwtUserPayload, ip: string) {
    const before = await this.prisma.unit.findUnique({ where: { id: BigInt(id) } });
    const row = await guardDb(
      () =>
        this.prisma.unit.update({
          where: { id: BigInt(id) },
          // status 缺省 = 不改动（停用/启用走行内开关）
          data: { name: dto.name, status: dto.status },
        }),
      {
        unique: { code: ERR.PRODUCT.UNIT_EXISTS, message: '单位名称已存在' },
        notFound: { code: ERR.PRODUCT.UNIT_NOT_FOUND, message: '单位不存在或已被删除' },
        context: 'unitUpdate',
      },
    ).catch((e) => refineNameConflict(this.prisma, 'unit', '单位', dto.name, e, BigInt(id)));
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
    // 规则 D2：被商品引用不可删（商品表 M2 落地，应用层显式拦截给出可读文案）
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
    createdAt: Date;
  }): UnitDto {
    return {
      id: Number(r.id),
      name: r.name,
      status: r.status as UnitDto['status'],
      createdAt: formatDateTime(r.createdAt),
    };
  }
}
