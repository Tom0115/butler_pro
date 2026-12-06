import { Injectable } from '@nestjs/common';
import { toWireId, toDbId } from '../../../common/utils/wire-id.js';
import { ERR, LOG_ACTIONS, LOG_MODULES, UNIT_STATUS_NAMES } from '@butler/api-contracts';
import type {
  BatchDeleteResult,
  BatchStatusResult,
  UnitBatchIdsDto,
  UnitBatchStatusDto,
  UnitDeleteDto,
  UnitSaveDto,
  UnitUpdateDto,
} from '@butler/api-contracts';
import { PrismaService } from '../../../common/prisma/prisma.service.js';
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
  UNIT_ROW_SELECT,
  planUnitUpdate,
  toUnitCreateData,
  toUnitDto,
  unitAuditSnapshot,
  unitCreateLogEntry,
  unitUpdateLogEntry,
  type UnitRow,
} from './unit-plan.js';
import { UnitQueryService } from './unit-query.service.js';

@Injectable()
export class UnitService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
    private readonly querySvc: UnitQueryService,
  ) {}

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
        (await this.querySvc.findInUseReasons([id], tx)).get(toWireId(id)) ?? null,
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
      inUseReasons: (ids, tx) => this.querySvc.findInUseReasons(ids, tx ?? this.prisma),
      deleteRows: async (tx, ids) =>
        (await tx.unit.deleteMany({ where: { id: { in: ids } } })).count,
    });
  }
}
