import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { toWireId, toDbId } from '../../../common/utils/wire-id.js';
import type { UnitDto, UnitIdDto, UnitListQuery } from '@butler/api-contracts';
import { PrismaService } from '../../../common/prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { pagedListSql } from '../../../common/db/page-query.js';
import { UNIT_IN_USE_REASON, UNIT_NOT_FOUND, UNIT_ROW_SELECT, toUnitDto, unitListConditions } from './unit-plan.js';

const UNIT_PAGE_SELECT = Prisma.sql`id, name, status::text AS status, version, created_at AS "createdAt"`;

type UnitPageRow = {
  id: bigint | null;
  name: string;
  status: string;
  version: number;
  createdAt: Date;
  total: bigint;
};

@Injectable()
export class UnitQueryService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: UnitListQuery) {
    const rows = await this.prisma.$queryRaw<UnitPageRow[]>(
      pagedListSql({
        select: UNIT_PAGE_SELECT,
        from: Prisma.sql`units`,
        where: Prisma.join(unitListConditions(query), ' AND '),
        orderBy: Prisma.sql`id DESC`,
        outerOrderBy: Prisma.sql`p.id DESC`,
        pageSize: query.pageSize,
        offset: (query.page - 1) * query.pageSize,
      }),
    );
    const total = Number(rows[0]?.total ?? 0);
    return {
      list: rows
        .filter((r): r is UnitPageRow & { id: bigint } => r.id != null)
        .map((r) => toUnitDto(r)),
      total,
    };
  }

  async detail(query: UnitIdDto): Promise<UnitDto> {
    const row = await this.prisma.unit.findUnique({
      where: { id: toDbId(query.id) },
      select: UNIT_ROW_SELECT,
    });
    if (!row) throw new BizException(UNIT_NOT_FOUND.code, UNIT_NOT_FOUND.message);
    return toUnitDto(row);
  }

  async options() {
    const rows = await this.prisma.unit.findMany({
      orderBy: { id: 'asc' },
      select: { id: true, name: true, status: true },
    });
    return {
      list: rows.map((r) => ({
        id: toWireId(r.id),
        name: r.name,
        status: r.status as UnitDto['status'],
      })),
    };
  }

  async findInUseReasons(
    ids: bigint[],
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const rows = await db.product.groupBy({
      by: ['unitId'],
      where: { unitId: { in: ids } },
      _count: { _all: true },
    });
    return new Map(
      rows
        .filter((r): r is typeof r & { unitId: bigint } => r.unitId !== null)
        .map((r) => [toWireId(r.unitId), UNIT_IN_USE_REASON]),
    );
  }
}
