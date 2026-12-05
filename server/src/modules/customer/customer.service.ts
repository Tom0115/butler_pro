import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma-client/client.js';
import { CUSTOMER_STATUS, ERR, LOG_ACTIONS, LOG_MODULES, CUSTOMER_STATUS_NAMES, normalizeForDup } from '@butler/api-contracts';
import { toWireId, toDbId } from '../../common/utils/wire-id.js';
import type {
  CustomerBatchDeleteResult,
  CustomerBatchIdsDto,
  CustomerBatchStatusDto,
  CustomerBatchStatusResult,
  CustomerDeleteDto,
  CustomerDto,
  CustomerEnsureDto,
  CustomerEnsureResult,
  CustomerListQuery,
  CustomerOption,
  CustomerSaveDto,
  CustomerUpdateDto,
} from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import {
  buildProductSearchPlan,
  buildProductSearchWhere,
  relevanceOrderSql,
  type ProductSearchPhase,
  type ProductSearchPlan,
} from '../product/item/product-search.js';
import { withWriteTx } from '../../common/db/write-tx.js';
import { casUpdate } from '../../common/crud/cas.js';
import { disabledMessage } from '../../common/utils/disabled-message.js';
import { runRowDelete } from '../../common/crud/row-delete.js';
import { runBatchStatus } from '../../common/crud/batch-status.js';
import { runBatchDelete } from '../../common/crud/batch-delete.js';
import { isPrismaKnownError, PRISMA_CODES } from '../../common/prisma/prisma-codes.js';
import { OperationLogService } from '../system/operation-log.service.js';
import type { AuthUser } from '../auth/auth.decorators.js';
import {
  CUSTOMER_BATCH_DELETE_RACE_MESSAGE,
  CUSTOMER_CAS,
  CUSTOMER_DELETE_RACE_MESSAGE,
  CUSTOMER_DUP_CREATE,
  CUSTOMER_DUP_UPDATE,
  CUSTOMER_IN_USE_MESSAGE,
  CUSTOMER_NOT_FOUND,
  CUSTOMER_ROW_SELECT,
  nextCustomerSearchPhase,
  planCustomerUpdate,
  toCustomerCreateData,
  toCustomerDto,
  type CustomerRow,
  type CustomerSearchPhaseOutcome,
  customerAuditSnapshot,
  customerCreateLogEntry,
  customerEnsureLogEntry,
  customerUpdateLogEntry,
} from './customer-plan.js';

type CustomerNameRow = { id: bigint; name: string; status: string };

type CustomerPageRow = {
  id: bigint | null;
  name: string;
  status: string;
  contact: string | null;
  phone: string | null;
  address: string | null;
  email: string | null;
  wechat: string | null;
  taxNo: string | null;
  bankName: string | null;
  bankAccount: string | null;
  remark: string | null;
  createdAt: Date;
  version: number;
  total_count: bigint;
};

type CustomerListPage = { list: CustomerDto[]; total: number };

@Injectable()
export class CustomerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
  ) {}

  async list(query: CustomerListQuery): Promise<CustomerListPage> {
    const base: Prisma.Sql[] = [];
    if (query.status) {
      base.push(Prisma.sql`status::text = ${query.status}`);
    }
    const keyword = query.keyword ?? '';
    if (!keyword.trim()) return this.fetchPage(query, base, null);

    const plan = buildProductSearchPlan(keyword);
    const executed: CustomerSearchPhaseOutcome[] = [];
    let page: CustomerListPage | null = null;
    for (;;) {
      const phase = nextCustomerSearchPhase(plan, executed);
      if (phase == null) return page!;
      const result = await this.fetchPage(query, base, { plan, phase });
      executed.push({ phase, total: result.total });
      page = result;
    }
  }

  private async fetchPage(
    query: CustomerListQuery,
    base: Prisma.Sql[],
    search: { plan: ProductSearchPlan; phase: ProductSearchPhase } | null,
  ): Promise<CustomerListPage> {
    const kw = search
      ? await buildProductSearchWhere(this.prisma, search.plan, search.phase, base, 'customers', {
          brandSurface: false,
        })
      : null;
    const whereSql = kw
      ? Prisma.sql`WHERE ${kw}`
      : base.length > 0
        ? Prisma.sql`WHERE ${Prisma.join(base, ' AND ')}`
        : Prisma.empty;
    const orderSql = search
      ? Prisma.sql`ORDER BY ${relevanceOrderSql(
          search.plan.q,
          search.phase === 'fallback-split' ? (search.plan.looseWords ?? search.plan.words) : search.plan.words,
          undefined,
          { specSurface: false },
        )}`
      : Prisma.sql`ORDER BY id DESC`;

    const skip = (query.page - 1) * query.pageSize;
    const sql = Prisma.sql`
      SELECT p.id, p.name, p.status, p.contact, p.phone, p.address, p.email, p.wechat,
             p.tax_no AS "taxNo", p.bank_name AS "bankName", p.bank_account AS "bankAccount",
             p.remark, p.created_at AS "createdAt", p.version, c.total_count
      FROM (SELECT count(*) AS total_count FROM customers ${whereSql}) c
      LEFT JOIN (
        SELECT id, name, status::text AS status, contact, phone, address, email, wechat,
               tax_no, bank_name, bank_account, remark, created_at, version
        FROM customers
        ${whereSql}
        ${orderSql}
        LIMIT ${query.pageSize} OFFSET ${skip}
      ) p ON true
    `;
    const rows = await this.prisma.$queryRaw<CustomerPageRow[]>(sql);
    const total = Number(rows[0]?.total_count ?? 0);
    return {
      list: rows
        .filter((r): r is CustomerPageRow & { id: bigint } => r.id != null)
        .map((r) => toCustomerDto(r)),
      total,
    };
  }

  async options(): Promise<{ list: CustomerOption[] }> {
    const rows = await this.prisma.customer.findMany({
      orderBy: { id: 'desc' },
      select: { id: true, name: true, status: true, searchText: true },
    });
    return {
      list: rows.map((r) => ({
        id: toWireId(r.id),
        name: r.name,
        status: r.status as CustomerOption['status'],
        searchText: r.searchText,
      })),
    };
  }

  async detail(id: bigint): Promise<CustomerDto> {
    const row = await this.prisma.customer.findUnique({
      where: { id },
      select: CUSTOMER_ROW_SELECT,
    });
    if (!row) {
      throw new BizException(CUSTOMER_NOT_FOUND.code, CUSTOMER_NOT_FOUND.message);
    }
    return toCustomerDto(row);
  }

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
        (await this.findInUseReasons([id], tx)).get(toWireId(id)) ?? null,
      deleteRow: async (tx, where) => (await tx.customer.deleteMany({ where })).count,
    });
  }

  async batchStatus(
    dto: CustomerBatchStatusDto,
    operator: AuthUser,
  ): Promise<CustomerBatchStatusResult> {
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
  ): Promise<CustomerBatchDeleteResult> {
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
      inUseReasons: (ids, tx) => this.findInUseReasons(ids, tx ?? this.prisma),
      deleteRows: async (tx, ids) =>
        (await tx.customer.deleteMany({ where: { id: { in: ids } } })).count,
    });
  }

  async ensure(
    dto: CustomerEnsureDto,
    operator: AuthUser,
  ): Promise<CustomerEnsureResult> {
    const existing = await this.findCustomerByName(dto.name);
    if (existing) {
      this.assertEnabled(existing);
      return { id: toWireId(existing.id), name: existing.name, created: false };
    }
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
        const row = await this.findCustomerByName(dto.name);
        if (row) {
          this.assertEnabled(row);
          return { id: toWireId(row.id), name: row.name, created: false };
        }
      }
      throw e;
    }
  }

  private async findInUseReasons(
    ids: bigint[],
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const idList = Prisma.join(ids.map((id) => Prisma.sql`${id}::bigint`));
    const rows = await db.$queryRaw<Array<{ customerId: bigint; reason: string }>>`
      SELECT customer_id AS "customerId",
             CASE WHEN bool_or(kind = 'sale') THEN '已有销售单' ELSE '已有退货单' END AS reason
      FROM (
        SELECT customer_id, 'sale' AS kind FROM sales_orders WHERE customer_id IN (${idList})
        UNION ALL
        SELECT customer_id, 'return' AS kind FROM sale_return_orders WHERE customer_id IN (${idList})
      ) ref
      WHERE customer_id IS NOT NULL
      GROUP BY customer_id
    `;
    return new Map(rows.map((r) => [toWireId(r.customerId), r.reason]));
  }

  private async findCustomerByName(name: string): Promise<CustomerNameRow | null> {
    const query = Prisma.sql`
      SELECT id, name, status::text AS status FROM customers
      WHERE name_norm = ${normalizeForDup(name)}
      LIMIT 1
    `;
    const rows = await this.prisma.$queryRaw<CustomerNameRow[]>(query);
    return rows[0] ?? null;
  }

  private assertEnabled(row: CustomerNameRow) {
    if (row.status !== CUSTOMER_STATUS.DISABLED) return;
    throw new BizException(ERR.CUSTOMER.DISABLED, disabledMessage('客户', row.name), {
      reason: 'archive_disabled_conflict',
      existing: { id: toWireId(row.id), name: row.name, status: row.status },
    });
  }
}
