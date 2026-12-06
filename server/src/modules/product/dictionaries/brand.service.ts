import { Injectable } from '@nestjs/common';
import { toWireId, toDbId } from '../../../common/utils/wire-id.js';
import { BRAND_STATUS_NAMES, ERR, LOG_ACTIONS, LOG_MODULES } from '@butler/api-contracts';
import type {
  BatchDeleteResult,
  BatchStatusResult,
  BrandBatchIdsDto,
  BrandBatchStatusDto,
  BrandDeleteDto,
  BrandDto,
  BrandSaveDto,
  BrandUpdateDto,
} from '@butler/api-contracts';
import { PrismaService } from '../../../common/prisma/prisma.service.js';
import { withWriteTx } from '../../../common/db/write-tx.js';
import { casUpdate } from '../../../common/crud/cas.js';
import { OperationLogService } from '../../../common/logger/operation-log.service.js';
import type { AuthUser } from '../../../common/security/auth-context.js';
import { runRowDelete } from '../../../common/crud/row-delete.js';
import { runBatchStatus } from '../../../common/crud/batch-status.js';
import { runBatchDelete } from '../../../common/crud/batch-delete.js';
import {
  BRAND_BATCH_DELETE_RACE_MESSAGE,
  BRAND_CAS,
  BRAND_DELETE_RACE_MESSAGE,
  BRAND_DUP_CREATE,
  BRAND_DUP_UPDATE,
  BRAND_IN_USE_MESSAGE,
  BRAND_ROW_SELECT,
  brandAuditSnapshot,
  brandCreateLogEntry,
  brandUpdateLogEntry,
  planBrandUpdate,
  toBrandCreateData,
  toBrandDto,
  type BrandRow,
} from './brand-plan.js';
import { BrandQueryService } from './brand-query.service.js';

@Injectable()
export class BrandService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
    private readonly querySvc: BrandQueryService,
  ) {}

  async create(dto: BrandSaveDto, operator: AuthUser): Promise<BrandDto> {
    return withWriteTx(
      this.prisma,
      { unique: BRAND_DUP_CREATE, context: 'brandCreate' },
      async (tx) => {
        const row = await tx.brand.create({
          data: { ...toBrandCreateData(dto), creatorId: operator.id },
        });
        await this.opLog.log(brandCreateLogEntry(operator, row), { tx });
        return toBrandDto(row);
      },
    );
  }

  async update(dto: BrandUpdateDto, operator: AuthUser): Promise<BrandDto> {
    const id = toDbId(dto.id);
    return withWriteTx(
      this.prisma,
      { unique: BRAND_DUP_UPDATE, context: 'brandUpdate' },
      async (tx) => {
        const outcome = await casUpdate({
          domain: BRAND_CAS,
          id,
          expectedVersion: dto.version,
          load: () => tx.brand.findUnique({ where: { id }, select: BRAND_ROW_SELECT }),
          plan: (before) => planBrandUpdate(dto, before),
          write: (where, data) =>
            tx.brand.updateManyAndReturn({ where, data, select: BRAND_ROW_SELECT }),
        });
        if (!outcome.changed) return toBrandDto(outcome.before);
        const { before, row } = outcome;
        await this.opLog.log(brandUpdateLogEntry(operator, before, row, outcome.changedFields), { tx });
        return toBrandDto(row);
      },
    );
  }

  async delete(dto: BrandDeleteDto, operator: AuthUser) {
    const id = toDbId(dto.id);
    return runRowDelete<BrandRow>({
      prisma: this.prisma,
      opLog: this.opLog,
      operator,
      cas: BRAND_CAS,
      id: dto.id,
      version: dto.version,
      context: 'brandDelete',
      label: '品牌',
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.BRAND_DELETE,
      inUseCode: ERR.PRODUCT.IN_USE,
      inUseRaceMessage: BRAND_DELETE_RACE_MESSAGE,
      inUseMessage: () => BRAND_IN_USE_MESSAGE,
      loadBefore: (tx) => tx.brand.findUnique({ where: { id }, select: BRAND_ROW_SELECT }),
      snapshot: brandAuditSnapshot,
      inUseReason: async (tx, id) =>
        (await this.querySvc.findInUseReasons([id], tx)).get(toWireId(id)) ?? null,
      deleteRow: async (tx, where) => (await tx.brand.deleteMany({ where })).count,
    });
  }

  async batchStatus(
    dto: BrandBatchStatusDto,
    operator: AuthUser,
  ): Promise<BatchStatusResult> {
    return runBatchStatus({
      prisma: this.prisma,
      opLog: this.opLog,
      operator,
      ids: dto.ids,
      status: dto.status,
      statusLabel: BRAND_STATUS_NAMES[dto.status],
      context: 'brandBatchStatus',
      label: '品牌',
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.BRAND_BATCH_STATUS,
      markChanged: (tx, ids) =>
        tx.brand.updateManyAndReturn({
          where: { id: { in: ids }, status: { not: dto.status } },
          data: { status: dto.status, version: { increment: 1 } },
          select: { id: true },
        }),
      findExisting: (tx, rest) =>
        tx.brand.findMany({ where: { id: { in: rest } }, select: { id: true } }),
    });
  }

  async batchDelete(
    dto: BrandBatchIdsDto,
    operator: AuthUser,
  ): Promise<BatchDeleteResult> {
    return runBatchDelete({
      prisma: this.prisma,
      opLog: this.opLog,
      operator,
      ids: dto.ids,
      context: 'brandBatchDelete',
      label: '品牌',
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.BRAND_BATCH_DELETE,
      table: 'brands',
      inUseCode: ERR.PRODUCT.IN_USE,
      inUseRaceMessage: BRAND_BATCH_DELETE_RACE_MESSAGE,
      listNames: (ids) =>
        this.prisma.brand.findMany({
          where: { id: { in: ids } },
          select: { id: true, name: true },
        }),
      inUseReasons: (ids, tx) => this.querySvc.findInUseReasons(ids, tx ?? this.prisma),
      deleteRows: async (tx, ids) =>
        (await tx.brand.deleteMany({ where: { id: { in: ids } } })).count,
    });
  }
}
