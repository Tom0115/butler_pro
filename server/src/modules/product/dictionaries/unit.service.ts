import { Injectable } from '@nestjs/common';
import { toWireId, toDbId } from '../../../common/utils/wire-id.js';
import { ERR, LOG_ACTIONS, LOG_MODULES, UNIT_STATUS_NAMES } from '@butler/api-contracts';
import type {
  BatchDeleteResult,
  BatchStatusResult,
  UnitBatchIdsDto,
  UnitBatchStatusDto,
  UnitDeleteDto,
  UnitDto,
  UnitIdDto,
  UnitListQuery,
  UnitSaveDto,
  UnitUpdateDto,
} from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { PrismaService } from '../../../common/prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { containsPattern } from '../../../common/utils/like-escape.js';
import { OperationLogService } from '../../../common/logger/operation-log.service.js';
import { runRowDelete } from '../../../common/crud/row-delete.js';
import { runBatchStatus } from '../../../common/crud/batch-status.js';
import { runBatchDelete } from '../../../common/crud/batch-delete.js';
import type { AuthUser } from '../../../common/security/auth-context.js';
import { withWriteTx } from '../../../common/db/write-tx.js';
import { casUpdate } from '../../../common/crud/cas.js';
import {
  UNIT_BATCH_DELETE_RACE_MESSAGE,
  UNIT_CAS,
  UNIT_DELETE_RACE_MESSAGE,
  UNIT_DUP_CREATE,
  UNIT_DUP_UPDATE,
  UNIT_IN_USE_MESSAGE,
  UNIT_IN_USE_REASON,
  UNIT_NOT_FOUND,
  UNIT_ROW_SELECT,
  planUnitUpdate,
  toUnitCreateData,
  toUnitDto,
  unitAuditSnapshot,
  unitCreateLogEntry,
  unitUpdateLogEntry,
  type UnitRow,
} from './unit-plan.js';

type UnitPageRow = {
  id: bigint | null;
  name: string;
  status: string;
  version: number;
  createdAt: Date;
  total_count: bigint | number;
};

@Injectable()
export class UnitService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
  ) {}

  async list(query: UnitListQuery) {
    const conds: Prisma.Sql[] = [];
    if (query.status) conds.push(Prisma.sql`status = ${query.status}::"UnitStatus"`);
    if (query.keyword) {
      const pattern = containsPattern(query.keyword);
      conds.push(Prisma.sql`name ILIKE ${pattern}`);
    }
    const whereSql =
      conds.length > 0 ? Prisma.sql`WHERE ${Prisma.join(conds, ' AND ')}` : Prisma.empty;
    const skip = (query.page - 1) * query.pageSize;
    const rows = await this.prisma.$queryRaw<UnitPageRow[]>(Prisma.sql`
      SELECT p.*, c.total_count
      FROM (SELECT count(*) AS total_count FROM units ${whereSql}) c
      LEFT JOIN (
        SELECT id, name, status::text AS status, version, created_at AS "createdAt"
        FROM units
        ${whereSql}
        ORDER BY id DESC
        LIMIT ${query.pageSize} OFFSET ${skip}
      ) p ON true
    `);
    const total = Number(rows[0]?.total_count ?? 0);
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

  async create(dto: UnitSaveDto, operator: AuthUser) {
    return withWriteTx(
      this.prisma,
      { unique: UNIT_DUP_CREATE, context: 'unitCreate' },
      async (tx) => {
        const row = await tx.unit.create({
          data: toUnitCreateData(dto),
        });
        await this.opLog.log(unitCreateLogEntry(operator, row), { tx });
        return toUnitDto(row);
      },
    );
  }

  async update(dto: UnitUpdateDto, operator: AuthUser) {
    const id = toDbId(dto.id);
    return withWriteTx(
      this.prisma,
      { unique: UNIT_DUP_UPDATE, context: 'unitUpdate' },
      async (tx) => {
        const outcome = await casUpdate({
          domain: UNIT_CAS,
          id,
          expectedVersion: dto.version,
          load: () => tx.unit.findUnique({ where: { id }, select: UNIT_ROW_SELECT }),
          plan: (before) => planUnitUpdate(dto, before),
          write: (where, data) =>
            tx.unit.updateManyAndReturn({ where, data, select: UNIT_ROW_SELECT }),
        });
        if (!outcome.changed) return toUnitDto(outcome.before);
        const { before, row } = outcome;
        await this.opLog.log(unitUpdateLogEntry(operator, before, row, outcome.changedFields), { tx });
        return toUnitDto(row);
      },
    );
  }

  async delete(dto: UnitDeleteDto, operator: AuthUser) {
    const id = toDbId(dto.id);
    return runRowDelete<UnitRow>({
      prisma: this.prisma,
      opLog: this.opLog,
      operator,
      cas: UNIT_CAS,
      id: dto.id,
      version: dto.version,
      context: 'unitDelete',
      label: '单位',
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.UNIT_DELETE,
      inUseCode: ERR.PRODUCT.IN_USE,
      inUseRaceMessage: UNIT_DELETE_RACE_MESSAGE,
      inUseMessage: () => UNIT_IN_USE_MESSAGE,
      loadBefore: (tx) => tx.unit.findUnique({ where: { id }, select: UNIT_ROW_SELECT }),
      snapshot: unitAuditSnapshot,
      inUseReason: async (tx, id) =>
        (await this.findInUseReasons([id], tx)).get(toWireId(id)) ?? null,
      deleteRow: async (tx, where) => (await tx.unit.deleteMany({ where })).count,
    });
  }

  async batchStatus(
    dto: UnitBatchStatusDto,
    operator: AuthUser,
  ): Promise<BatchStatusResult> {
    return runBatchStatus({
      prisma: this.prisma,
      opLog: this.opLog,
      operator,
      ids: dto.ids,
      status: dto.status,
      statusLabel: UNIT_STATUS_NAMES[dto.status],
      context: 'unitBatchStatus',
      label: '单位',
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.UNIT_BATCH_STATUS,
      markChanged: (tx, ids) =>
        tx.unit.updateManyAndReturn({
          where: { id: { in: ids }, status: { not: dto.status } },
          data: { status: dto.status, version: { increment: 1 } },
          select: { id: true },
        }),
      findExisting: (tx, rest) =>
        tx.unit.findMany({ where: { id: { in: rest } }, select: { id: true } }),
    });
  }

  async batchDelete(
    dto: UnitBatchIdsDto,
    operator: AuthUser,
  ): Promise<BatchDeleteResult> {
    return runBatchDelete({
      prisma: this.prisma,
      opLog: this.opLog,
      operator,
      ids: dto.ids,
      context: 'unitBatchDelete',
      label: '单位',
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.UNIT_BATCH_DELETE,
      table: 'units',
      inUseCode: ERR.PRODUCT.IN_USE,
      inUseRaceMessage: UNIT_BATCH_DELETE_RACE_MESSAGE,
      listNames: (ids) =>
        this.prisma.unit.findMany({
          where: { id: { in: ids } },
          select: { id: true, name: true },
        }),
      inUseReasons: (ids, tx) => this.findInUseReasons(ids, tx ?? this.prisma),
      deleteRows: async (tx, ids) =>
        (await tx.unit.deleteMany({ where: { id: { in: ids } } })).count,
    });
  }

  private async findInUseReasons(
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
}
