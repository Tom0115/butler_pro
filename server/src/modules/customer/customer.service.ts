import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma-client/client.js';
import {
  CUSTOMER_STATUS,
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
} from '@butler/api-contracts';
import type {
  CustomerBatchDeleteResult,
  CustomerBatchIdsDto,
  CustomerBatchStatusDto,
  CustomerDto,
  CustomerEnsureDto,
  CustomerEnsureResult,
  CustomerListQuery,
  CustomerSaveDto,
  CustomerUpdateDto,
} from '@butler/api-contracts';
import { CUSTOMER_STATUS_NAMES } from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { FundLedgerService } from '../fund/fund-ledger.service.js';
import { guardDb } from '../../common/prisma/guard-db.js';
import { isPrismaKnownError, PRISMA_CODES } from '../../common/prisma/prisma-codes.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { formatDateTime, formatDate } from '../../common/utils/date.js';
import { moneyText } from '../../common/utils/money.js';
import { type KeywordUnit, planKeyword, unitNeedles } from '../../common/utils/brand-keyword.js';
import { OperationLogService } from '../system/operation-log.service.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';
import { applyStatementBudget } from '../../common/db/statement-budget.js';



@Injectable()
export class CustomerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
    private readonly fundLedger: FundLedgerService,
  ) {}




  async list(query: CustomerListQuery) {
    const hasDebt = query.hasDebt === true;
    const debtIds = hasDebt ? await this.fundLedger.debtCustomerIds() : null;
    const base: Prisma.CustomerWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(debtIds ? { id: { in: debtIds.map((v) => BigInt(v)) } } : {}),
    };

    const keyword = query.keyword?.trim() ?? '';
    if (!keyword) return this.customerPage(base, query, []);
    const plan = planKeyword(keyword);
    if (plan.precise.length > 0) {
      const precise = await this.customerPage(base, query, plan.precise);
      if (precise.total > 0) return precise;

      if (plan.fallback.length === 0) return precise;
    }
    return this.customerPage(base, query, plan.fallback);
  }


  private async customerPage(
    base: Prisma.CustomerWhereInput,
    query: CustomerListQuery,
    units: KeywordUnit[],
  ) {
    let where = base;
    if (units.length > 0) {
      where = {
        ...base,
        AND: units.map((unit) => ({
          OR: unitNeedles(unit).flatMap((n) => [
            { name: { contains: n, mode: 'insensitive' as const } },
            { contact: { contains: n, mode: 'insensitive' as const } },
            { phone: { contains: n, mode: 'insensitive' as const } },
            { remark: { contains: n, mode: 'insensitive' as const } },
          ]),
        })),
      };
    }
    const [rows, total, matchedIds] = await Promise.all([
      this.prisma.customer.findMany({
        where,
        orderBy: { id: 'asc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.customer.count({ where }),
      this.prisma.customer.findMany({ where, select: { id: true } }),
    ]);

    const balances = await this.fundLedger.balancesOf(matchedIds.map((r) => r.id));
    let balanceSum = new Prisma.Decimal(0);
    for (const v of balances.values()) balanceSum = balanceSum.add(v);
    return {
      list: rows.map((r) => this.toDto(r, balances.get(Number(r.id)))),
      total,
      totals: [{ label: '欠款', value: moneyText(balanceSum) }],
    };
  }


  async batchDelete(
    dto: CustomerBatchIdsDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<CustomerBatchDeleteResult> {
    const ids = dto.ids;
    const customers = await this.prisma.customer.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true },
    });
    const referenced = await this.referenceReasons(ids);
    const found = new Set(customers.map((c) => c.id.toString()));

    const deletable: bigint[] = [];
    const skipped: CustomerBatchDeleteResult['skipped'] = [];
    for (const id of ids) {
      const key = id.toString();
      const row = customers.find((c) => c.id.toString() === key);
      if (!found.has(key)) {
        skipped.push({ id, name: `#${id}`, reason: '不存在或已被删除' });
      } else if (referenced.has(key)) {
        skipped.push({ id, name: row!.name, reason: referenced.get(key)! });
      } else {
        deletable.push(BigInt(id));
      }
    }
    let deleted = 0;
    if (deletable.length) {
      deleted = await guardDb(
        () =>
          this.prisma.$transaction(async (tx) => {
            await applyStatementBudget(tx);
            const r = await tx.customer.deleteMany({ where: { id: { in: deletable } } });
            return r.count;
          }),
        {
          fk: {
            code: ERR.CUSTOMER.IN_USE,
            message: '部分客户已被单据引用，本次未删除任何客户',
          },
        },
      );
    }

    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.CUSTOMER,
      action: LOG_ACTIONS.CUSTOMER_BATCH_DELETE,
      targetDesc: `客户批量删除（${deleted} 个，跳过 ${skipped.length} 个）`,
      detail: { deleted, deletedIds: deletable.map((id) => Number(id)), skipped },
      ip,
    });
    return { deleted, skipped };
  }


  private async referenceReasons(ids: number[]): Promise<Map<string, string>> {
    const bigIds = ids.map((v) => BigInt(v));
    const [sales, returns, payments, openings] = await Promise.all([
      this.prisma.salesOrder.findMany({
        where: { customerId: { in: bigIds } },
        distinct: ['customerId'],
        select: { customerId: true },
      }),
      this.prisma.saleReturnOrder.findMany({
        where: { customerId: { in: bigIds } },
        distinct: ['customerId'],
        select: { customerId: true },
      }),
      this.prisma.payment.findMany({
        where: { customerId: { in: bigIds } },
        distinct: ['customerId'],
        select: { customerId: true },
      }),
      this.prisma.openingDebt.findMany({
        where: { customerId: { in: bigIds } },
        distinct: ['customerId'],
        select: { customerId: true },
      }),
    ]);
    const out = new Map<string, string>();
    const mark = (
      rows: Array<{ customerId: bigint | null }>,
      reason: string,
    ) => {
      for (const r of rows) {
        if (r.customerId == null) continue;
        const key = r.customerId.toString();
        if (!out.has(key)) out.set(key, reason);
      }
    };
    mark(sales as Array<{ customerId: bigint | null }>, '已有销售单');
    mark(returns as Array<{ customerId: bigint | null }>, '已有退货单');
    mark(payments as Array<{ customerId: bigint | null }>, '已有收款单');
    mark(openings as Array<{ customerId: bigint | null }>, '已有期初欠款');
    return out;
  }


  async batchStatus(
    dto: CustomerBatchStatusDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<{ updated: number }> {
    const ids = dto.ids.map((n) => BigInt(n));
    const result = await this.prisma.customer.updateMany({
      where: { id: { in: ids } },
      data: { status: dto.status },
    });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.CUSTOMER,
      action: LOG_ACTIONS.CUSTOMER_BATCH_STATUS,
      targetDesc: `客户批量${CUSTOMER_STATUS_NAMES[dto.status]}（${result.count} 个）`,
      detail: { count: result.count, status: dto.status, ids: dto.ids },
      ip,
    });
    return { updated: result.count };
  }

  async detail(id: number): Promise<CustomerDto> {
    const row = await this.prisma.customer.findUnique({ where: { id: BigInt(id) } });
    if (!row) {
      throw new BizException(ERR.CUSTOMER.NOT_FOUND, '客户不存在或已被删除');
    }
    return this.toDto(row);
  }


  async stats(id: number) {
    const exists = await this.prisma.customer.findUnique({
      where: { id: BigInt(id) },
      select: { id: true },
    });
    if (!exists) {
      throw new BizException(ERR.CUSTOMER.NOT_FOUND, '客户不存在或已被删除');
    }
    const [totals, recent] = await Promise.all([
      this.prisma.salesOrder.aggregate({
        where: { customerId: BigInt(id), status: 'completed' },
        _count: { _all: true },
        _sum: { totalAmount: true },
        _max: { saleDate: true },
      }),
      this.prisma.salesOrder.findMany({
        where: { customerId: BigInt(id), status: 'completed' },
        select: { id: true, orderNo: true, saleDate: true, totalAmount: true, status: true },
        orderBy: { id: 'desc' },
        take: 8,
      }),
    ]);
    return {
      orderCount: totals._count._all,
      totalAmount: moneyText(totals._sum.totalAmount ?? '0'),
      lastSaleDate: totals._max.saleDate != null ? formatDate(totals._max.saleDate) : null,
      recentOrders: recent.map((o) => ({
        id: Number(o.id),
        orderNo: o.orderNo,
        saleDate: formatDate(o.saleDate),
        totalAmount: moneyText(o.totalAmount),
        status: o.status as 'pending' | 'completed',
      })),
    };
  }

  async create(dto: CustomerSaveDto, operator: JwtUserPayload, ip: string): Promise<CustomerDto> {
    const row = await guardDb(
      () => this.prisma.customer.create({ data: this.toData(dto) }),

      { unique: { code: ERR.CUSTOMER.IN_USE, message: '客户名称已存在（不区分大小写）' } },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.CUSTOMER,
      action: LOG_ACTIONS.CUSTOMER_CREATE,
      targetId: row.id,
      targetDesc: `客户 ${row.name}`,
      ip,
    });
    return this.toDto(row);
  }


  async update(dto: CustomerUpdateDto, operator: JwtUserPayload, ip: string): Promise<CustomerDto> {
    const before = await this.prisma.customer.findUnique({ where: { id: BigInt(dto.id) } });
    const row = await guardDb(
      () =>
        this.prisma.customer.update({
          where: { id: BigInt(dto.id) },
          data: {
            ...this.toData(dto),

            ...(dto.status ? { status: dto.status } : {}),
          },
        }),
      {
        unique: { code: ERR.CUSTOMER.IN_USE, message: '客户名称已存在（不区分大小写）' },
        notFound: { code: ERR.CUSTOMER.NOT_FOUND, message: '客户不存在或已被删除' },
      },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.CUSTOMER,
      action: LOG_ACTIONS.CUSTOMER_UPDATE,
      targetId: row.id,
      targetDesc: `客户 ${row.name}`,
      detail: {
        before: { name: before?.name, contact: before?.contact, phone: before?.phone },
        after: { name: row.name, contact: row.contact, phone: row.phone },
      },
      ip,
    });
    return this.toDto(row);
  }


  async ensure(dto: CustomerEnsureDto, operator: JwtUserPayload, ip: string): Promise<CustomerEnsureResult> {
    const existing = await this.prisma.customer.findFirst({
      where: { name: { equals: dto.name, mode: 'insensitive' } },
    });
    if (existing) {
      if (existing.status === CUSTOMER_STATUS.DISABLED) {
        throw new BizException(
          ERR.CUSTOMER.DISABLED,
          `客户「${existing.name}」已停用，请先在客户管理中启用后再使用`,
        );
      }
      return { id: Number(existing.id), name: existing.name, created: false };
    }
    try {
      const row = await this.prisma.customer.create({
        data: { name: dto.name },
        select: { id: true, name: true },
      });
      await this.opLog.log({
        userId: BigInt(operator.sub),
        username: operator.username,
        module: LOG_MODULES.CUSTOMER,
        action: LOG_ACTIONS.CUSTOMER_CREATE,
        targetId: row.id,
        targetDesc: `客户 ${row.name}（随手建）`,
        ip,
      });
      return { id: Number(row.id), name: row.name, created: true };
    } catch (e) {
      if (isPrismaKnownError(e, PRISMA_CODES.UNIQUE)) {
        const row = await this.prisma.customer.findFirstOrThrow({
          where: { name: { equals: dto.name, mode: 'insensitive' } },
          select: { id: true, name: true, status: true },
        });
        if (row.status === CUSTOMER_STATUS.DISABLED) {
          throw new BizException(
            ERR.CUSTOMER.DISABLED,
            `客户「${row.name}」已停用，请先在客户管理中启用后再使用`,
          );
        }
        return { id: Number(row.id), name: row.name, created: false };
      }
      throw e;
    }
  }

  async delete(id: number, operator: JwtUserPayload, ip: string) {

    const reasons = await this.referenceReasons([id]);
    const reason = reasons.get(String(id));
    if (reason != null) {
      throw new BizException(
        ERR.CUSTOMER.IN_USE,
        `该客户${reason}，无法删除；可改为停用（历史单据与往来余额会保留）`,
      );
    }
    const row = await guardDb(
      () => this.prisma.customer.delete({ where: { id: BigInt(id) } }),
      {
        notFound: { code: ERR.CUSTOMER.NOT_FOUND, message: '客户不存在或已被删除' },

        fk: { code: ERR.CUSTOMER.IN_USE, message: '该客户已被单据引用，无法删除' },
      },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.CUSTOMER,
      action: LOG_ACTIONS.CUSTOMER_DELETE,
      targetId: row.id,
      targetDesc: `客户 ${row.name}`,
      ip,
    });
    return { success: true as const };
  }




  private toData(dto: CustomerSaveDto) {
    return {
      name: dto.name,
      contact: dto.contact,
      phone: dto.phone,
      address: dto.address,
      email: dto.email,
      wechat: dto.wechat,
      taxNo: dto.taxNo,
      bankName: dto.bankName,
      bankAccount: dto.bankAccount,
      remark: dto.remark,
    };
  }

  private toDto(r: {
    id: bigint;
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
  }, balance?: string): CustomerDto {
    return {
      id: Number(r.id),
      name: r.name,
      status: r.status as CustomerDto['status'],
      contact: r.contact,
      phone: r.phone,
      address: r.address,
      email: r.email,
      wechat: r.wechat,
      taxNo: r.taxNo,
      bankName: r.bankName,
      bankAccount: r.bankAccount,
      remark: r.remark,
      createdAt: formatDateTime(r.createdAt),

      balance,
    };
  }
}
