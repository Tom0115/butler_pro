import { Injectable } from '@nestjs/common';
import { ERR, LOG_ACTIONS, LOG_MODULES, CUSTOMER_STATUS_NAMES } from '@butler/api-contracts';
import { toWireId, toDbId } from '../../common/utils/wire-id.js';
import type {
  BatchDeleteResult,
  BatchStatusResult,
  CustomerBatchIdsDto,
  CustomerBatchStatusDto,
  CustomerDeleteDto,
  CustomerDto,
  CustomerEnsureDto,
  CustomerEnsureResult,
  CustomerSaveDto,
  CustomerUpdateDto,
} from '@butler/api-contracts';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { withWriteTx } from '../../common/db/write-tx.js';
import { casUpdate } from '../../common/crud/cas.js';
import { runRowDelete } from '../../common/crud/row-delete.js';
import { runBatchStatus } from '../../common/crud/batch-status.js';
import { runBatchDelete } from '../../common/crud/batch-delete.js';
import { isPrismaKnownError, PRISMA_CODES } from '../../common/prisma/prisma-codes.js';
import { OperationLogService } from '../../common/logger/operation-log.service.js';
import type { AuthUser } from '../../common/security/auth-context.js';
import {
  CUSTOMER_BATCH_DELETE_RACE_MESSAGE,
  CUSTOMER_CAS,
  CUSTOMER_DELETE_RACE_MESSAGE,
  CUSTOMER_DUP_CREATE,
  CUSTOMER_DUP_UPDATE,
  CUSTOMER_IN_USE_MESSAGE,
  CUSTOMER_ROW_SELECT,
  classifyCustomerEnsureStatus,
  planCustomerUpdate,
  toCustomerCreateData,
  toCustomerDto,
  type CustomerNameRow,
  type CustomerRow,
  customerAuditSnapshot,
  customerCreateLogEntry,
  customerEnsureLogEntry,
  customerUpdateLogEntry,
} from './customer-plan.js';
import { CustomerQueryService } from './customer-query.service.js';

@Injectable()
export class CustomerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
    private readonly querySvc: CustomerQueryService,
  ) {}

  async create(dto: CustomerSaveDto, operator: AuthUser): Promise<CustomerDto> {
    return withWriteTx(
      this.prisma,
      { unique: CUSTOMER_DUP_CREATE, context: 'customerCreate' },
      async (tx) => {
        const row = await tx.customer.create({
          data: { ...toCustomerCreateData(dto), creatorId: operator.id },
        });
        await this.opLog.log(customerCreateLogEntry(operator, row), { tx });
        return toCustomerDto(row);
      },
    );
  }

  async update(dto: CustomerUpdateDto, operator: AuthUser): Promise<CustomerDto> {
    const id = toDbId(dto.id);
    return withWriteTx(
      this.prisma,
      { unique: CUSTOMER_DUP_UPDATE, context: 'customerUpdate' },
      async (tx) => {
        const outcome = await casUpdate({
          domain: CUSTOMER_CAS,
          id,
          expectedVersion: dto.version,
          load: () => tx.customer.findUnique({ where: { id }, select: CUSTOMER_ROW_SELECT }),
          plan: (before) => planCustomerUpdate(dto, before),
          write: (where, data) =>
            tx.customer.updateManyAndReturn({
              where,
              data,
              select: CUSTOMER_ROW_SELECT,
            }),
        });
        if (!outcome.changed) return toCustomerDto(outcome.before);
        const { before, row } = outcome;
        await this.opLog.log(customerUpdateLogEntry(operator, before, row, outcome.changedFields), { tx });
        return toCustomerDto(row);
      },
    );
  }

  async delete(dto: CustomerDeleteDto, operator: AuthUser) {
    const id = toDbId(dto.id);
    return runRowDelete<CustomerRow>({
      prisma: this.prisma,
      opLog: this.opLog,
      operator,
      cas: CUSTOMER_CAS,
      id: dto.id,
      version: dto.version,
      context: 'customerDelete',
      label: '客户',
      module: LOG_MODULES.CUSTOMER,
      action: LOG_ACTIONS.CUSTOMER_DELETE,
      inUseCode: ERR.CUSTOMER.IN_USE,
      inUseRaceMessage: CUSTOMER_DELETE_RACE_MESSAGE,
      inUseMessage: CUSTOMER_IN_USE_MESSAGE,
      loadBefore: (tx) => tx.customer.findUnique({ where: { id }, select: CUSTOMER_ROW_SELECT }),
      snapshot: customerAuditSnapshot,
      inUseReason: async (tx, id) =>
        (await this.querySvc.findInUseReasons([id], tx)).get(toWireId(id)) ?? null,
      deleteRow: async (tx, where) => (await tx.customer.deleteMany({ where })).count,
    });
  }

  async batchStatus(
    dto: CustomerBatchStatusDto,
    operator: AuthUser,
  ): Promise<BatchStatusResult> {
    return runBatchStatus({
      prisma: this.prisma,
      opLog: this.opLog,
      operator,
      ids: dto.ids,
      status: dto.status,
      statusLabel: CUSTOMER_STATUS_NAMES[dto.status],
      context: 'customerBatchStatus',
      label: '客户',
      module: LOG_MODULES.CUSTOMER,
      action: LOG_ACTIONS.CUSTOMER_BATCH_STATUS,
      markChanged: (tx, ids) =>
        tx.customer.updateManyAndReturn({
          where: { id: { in: ids }, status: { not: dto.status } },
          data: { status: dto.status, version: { increment: 1 } },
          select: { id: true },
        }),
      findExisting: (tx, rest) =>
        tx.customer.findMany({ where: { id: { in: rest } }, select: { id: true } }),
    });
  }

  async batchDelete(
    dto: CustomerBatchIdsDto,
    operator: AuthUser,
  ): Promise<BatchDeleteResult> {
    return runBatchDelete({
      prisma: this.prisma,
      opLog: this.opLog,
      operator,
      ids: dto.ids,
      context: 'customerBatchDelete',
      label: '客户',
      module: LOG_MODULES.CUSTOMER,
      action: LOG_ACTIONS.CUSTOMER_BATCH_DELETE,
      table: 'customers',
      inUseCode: ERR.CUSTOMER.IN_USE,
      inUseRaceMessage: CUSTOMER_BATCH_DELETE_RACE_MESSAGE,
      listNames: (ids) =>
        this.prisma.customer.findMany({
          where: { id: { in: ids } },
          select: { id: true, name: true },
        }),
      inUseReasons: (ids, tx) => this.querySvc.findInUseReasons(ids, tx ?? this.prisma),
      deleteRows: async (tx, ids) =>
        (await tx.customer.deleteMany({ where: { id: { in: ids } } })).count,
    });
  }

  async ensure(
    dto: CustomerEnsureDto,
    operator: AuthUser,
  ): Promise<CustomerEnsureResult> {
    const enabled = await this.findEnabledByName(dto.name);
    if (enabled) return { id: toWireId(enabled.id), name: enabled.name, created: false };
    try {
      const row = await withWriteTx(this.prisma, { context: 'customerEnsure' }, async (tx) => {
        const created = await tx.customer.create({
          data: { ...toCustomerCreateData({ name: dto.name }), creatorId: operator.id },
        });
        await this.opLog.log(customerEnsureLogEntry(operator, created), { tx });
        return created;
      });
      return { id: toWireId(row.id), name: row.name, created: true };
    } catch (e) {
      if (isPrismaKnownError(e, PRISMA_CODES.UNIQUE)) {
        const again = await this.findEnabledByName(dto.name);
        if (again) return { id: toWireId(again.id), name: again.name, created: false };
      }
      throw e;
    }
  }

  private async findEnabledByName(name: string): Promise<CustomerNameRow | null> {
    const row = await this.querySvc.findCustomerByName(name);
    if (!row) return null;
    const conflict = classifyCustomerEnsureStatus(row);
    if (conflict) throw new BizException(conflict.code, conflict.message, conflict.details);
    return row;
  }
}
