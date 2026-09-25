import { Injectable } from '@nestjs/common';
import {
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
} from '@butler/api-contracts';
import type {
  CustomerBatchDeleteResult,
  CustomerBatchIdsDto,
  CustomerDto,
  CustomerEnsureDto,
  CustomerEnsureResult,
  CustomerListQuery,
  CustomerSaveDto,
  CustomerStatementQuery,
  SupplierDto,
  SupplierListQuery,
  SupplierSaveDto,
} from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { guardDb } from '../../common/prisma/guard-db.js';
import { isPrismaKnownError, PRISMA_CODES } from '../../common/prisma/prisma-codes.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { formatDateTime, formatDate, parseDate } from '../../common/utils/date.js';
import { dec, moneyText, type DecInput } from '../../common/utils/money.js';
import { FundBalanceService } from '../fund/fund-balance.service.js';
import { OperationLogService } from '../system/operation-log.service.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';

/**
 * 供应商 / 客户 CRUD（REQUIREMENTS 5.7）。
 * 名称唯一由 DB unique + guardDb 兜底（规则 B7）；期初应付/应收随建档录入。
 * 当前余额不落表（M5 由流水推导）；无 status；删除引用保护见各方法注释。
 */

@Injectable()
export class PartnerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
    private readonly fundBalance: FundBalanceService,
  ) {}

  // ---------------- 供应商 ----------------

  async supplierList(query: SupplierListQuery) {
    const where = query.keyword
      ? {
          OR: [
            { name: { contains: query.keyword } },
            { contact: { contains: query.keyword } },
            { phone: { contains: query.keyword } },
          ],
        }
      : undefined;
    const [rows, total] = await Promise.all([
      this.prisma.supplier.findMany({
        where,
        orderBy: { id: 'asc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.supplier.count({ where }),
    ]);
    return { list: rows.map((r) => this.toSupplierDto(r)), total };
  }

  async supplierDetail(id: number): Promise<SupplierDto> {
    const row = await this.prisma.supplier.findUnique({ where: { id: BigInt(id) } });
    if (!row) {
      throw new BizException(ERR.PARTNER.SUPPLIER_NOT_FOUND, '供应商不存在或已被删除');
    }
    return this.toSupplierDto(row);
  }

  async supplierCreate(dto: SupplierSaveDto, operator: JwtUserPayload, ip: string): Promise<SupplierDto> {
    const row = await guardDb(
      () =>
        this.prisma.supplier.create({
          data: {
            name: dto.name,
            contact: dto.contact,
            phone: dto.phone,
            address: dto.address,
            email: dto.email,
            wechat: dto.wechat,
            openingBalance: moneyText(dto.openingBalance),
            remark: dto.remark,
          },
        }),
      { unique: { code: ERR.PARTNER.SUPPLIER_IN_USE, message: '供应商名称已存在' } },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PARTNER,
      action: LOG_ACTIONS.SUPPLIER_CREATE,
      targetId: row.id,
      targetDesc: `供应商 ${row.name}`,
      ip,
    });
    return this.toSupplierDto(row);
  }

  async supplierUpdate(id: number, dto: SupplierSaveDto, operator: JwtUserPayload, ip: string): Promise<SupplierDto> {
    const before = await this.prisma.supplier.findUnique({ where: { id: BigInt(id) } });
    const row = await guardDb(
      () =>
        this.prisma.supplier.update({
          where: { id: BigInt(id) },
          data: {
            name: dto.name,
            contact: dto.contact,
            phone: dto.phone,
            address: dto.address,
            email: dto.email,
            wechat: dto.wechat,
            openingBalance: moneyText(dto.openingBalance),
            remark: dto.remark,
          },
        }),
      {
        unique: { code: ERR.PARTNER.SUPPLIER_IN_USE, message: '供应商名称已存在' },
        notFound: { code: ERR.PARTNER.SUPPLIER_NOT_FOUND, message: '供应商不存在或已被删除' },
      },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PARTNER,
      action: LOG_ACTIONS.SUPPLIER_UPDATE,
      targetId: row.id,
      targetDesc: `供应商 ${row.name}`,
      detail: {
        before: {
          name: before?.name,
          contact: before?.contact,
          phone: before?.phone,
          openingBalance: before?.openingBalance.toString(),
        },
        after: {
          name: row.name,
          contact: row.contact,
          phone: row.phone,
          openingBalance: row.openingBalance.toString(),
        },
      },
      ip,
    });
    return this.toSupplierDto(row);
  }

  async supplierDelete(id: number, operator: JwtUserPayload, ip: string) {
    const row = await guardDb(
      () => this.prisma.supplier.delete({ where: { id: BigInt(id) } }),
      {
        notFound: { code: ERR.PARTNER.SUPPLIER_NOT_FOUND, message: '供应商不存在或已被删除' },
        // M3 起被采购单/入库单引用（FK Restrict）；默认供应商引用为 SetNull 不拦删
        fk: { code: ERR.PARTNER.SUPPLIER_IN_USE, message: '该供应商已被单据引用，无法删除' },
      },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PARTNER,
      action: LOG_ACTIONS.SUPPLIER_DELETE,
      targetId: row.id,
      targetDesc: `供应商 ${row.name}`,
      ip,
    });
    return { success: true as const };
  }

  // ---------------- 客户 ----------------

  /**
   * 客户列表（行内带实时总欠款 balance = 期初 + 累计销售 − 收款 − 退货，资金模块推导）：
   * 关键词走 SQL，欠款筛选与分页在推导后的内存中完成（余额推导本身遍历全部客户，千级毫秒级）。
   */
  async customerList(query: CustomerListQuery) {
    const where = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.keyword
        ? {
            OR: [
              { name: { contains: query.keyword } },
              { contact: { contains: query.keyword } },
              { phone: { contains: query.keyword } },
            ],
          }
        : {}),
    };
    const rows = await this.prisma.customer.findMany({ where, orderBy: { id: 'asc' } });
    const { list: balances } = await this.fundBalance.receivableList();
    const balanceById = new Map(balances.map((b) => [b.partyId, b.balance]));

    const merged = rows.map((r) => ({
      ...this.toCustomerDto(r),
      balance: balanceById.get(Number(r.id)) ?? '0.00',
    }));
    // 欠款口径（按总欠款）：owe = 余额 > 0（客户欠着钱）；zero = 余额 ≤ 0（含预收/多收的负余额）
    const filtered =
      query.debtFilter === 'zero'
        ? merged.filter((r) => !dec(r.balance).gt(0))
        : query.debtFilter === 'owe'
          ? merged.filter((r) => dec(r.balance).gt(0))
          : merged;

    const total = filtered.length;
    const list = filtered.slice((query.page - 1) * query.pageSize, query.page * query.pageSize);
    return { list, total };
  }

  /**
   * 客户批量删除（客户列表多选 → 删除，与商品批量删除同口径）：
   * 已有销售单/退换货单/收付款记录的客户跳过并回报原因，其余在一个事务里删除；
   * 并发插入单据导致的外键冲突由 guardDb 整批兜底。
   */
  async customerBatchDelete(
    dto: CustomerBatchIdsDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<CustomerBatchDeleteResult> {
    const ids = dto.ids;
    const [customers, hasSales, hasPayment] = await Promise.all([
      this.prisma.customer.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true },
      }),
      this.prisma.salesOrder.findMany({
        where: { customerId: { in: ids } },
        distinct: ['customerId'],
        select: { customerId: true },
      }),
      this.prisma.paymentRecord.findMany({
        where: { customerId: { in: ids } },
        distinct: ['customerId'],
        select: { customerId: true },
      }),
    ]);
    const referenced = new Set(
      [...hasSales.map((r) => r.customerId), ...hasPayment.map((r) => r.customerId)]
        .filter((v): v is bigint => v !== null)
        .map((v) => v.toString()),
    );
    const found = new Set(customers.map((c) => c.id.toString()));

    const deletable: bigint[] = [];
    const skipped: CustomerBatchDeleteResult['skipped'] = [];
    for (const id of ids) {
      const key = id.toString();
      const row = customers.find((c) => c.id.toString() === key);
      if (!found.has(key)) {
        skipped.push({ id, name: `#${id}`, reason: '不存在或已被删除' });
      } else if (referenced.has(key)) {
        skipped.push({ id, name: row!.name, reason: '已有销售单或收款记录' });
      } else {
        deletable.push(BigInt(id));
      }
    }
    let deleted = 0;
    if (deletable.length) {
      deleted = await guardDb(
        () =>
          this.prisma.$transaction(async (tx) => {
            const r = await tx.customer.deleteMany({ where: { id: { in: deletable } } });
            return r.count;
          }),
        {
          fk: {
            code: ERR.PARTNER.CUSTOMER_IN_USE,
            message: '部分客户已被单据引用，本次未删除任何客户',
          },
        },
      );
    }

    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PARTNER,
      action: LOG_ACTIONS.CUSTOMER_BATCH_DELETE,
      targetDesc: `客户批量删除（${deleted} 个，跳过 ${skipped.length} 个）`,
      detail: { deleted, deletedIds: deletable.map((id) => Number(id)), skipped },
      ip,
    });
    return { deleted, skipped };
  }

  async customerDetail(id: number): Promise<CustomerDto> {
    const row = await this.prisma.customer.findUnique({ where: { id: BigInt(id) } });
    if (!row) {
      throw new BizException(ERR.PARTNER.CUSTOMER_NOT_FOUND, '客户不存在或已被删除');
    }
    return this.toCustomerDto(row);
  }

  /**
   * 客户 360 视图（2026-09-24，客户域增强②）：账龄（fund 域 FIFO 推导，口径见
   * CustomerAgingSchema 头注释）+ 累计成交（completed 聚合，lastSaleDate 为流失判断锚点）
   * + 近期单据（completed/pending 各 8 张，id 供跳转销售详情——发现入口在画像、操作终点在列表）
   */
  async customerStats(id: number) {
    const exists = await this.prisma.customer.findUnique({
      where: { id: BigInt(id) },
      select: { id: true },
    });
    if (!exists) {
      throw new BizException(ERR.PARTNER.CUSTOMER_NOT_FOUND, '客户不存在或已被删除');
    }
    const [aging, totals, recent] = await Promise.all([
      this.fundBalance.customerAging(id),
      this.prisma.salesOrder.aggregate({
        where: { customerId: BigInt(id), status: 'completed' },
        _count: { _all: true },
        _sum: { totalAmount: true },
        _max: { saleDate: true },
      }),
      this.prisma.salesOrder.findMany({
        where: { customerId: BigInt(id), status: { in: ['completed', 'pending'] } },
        select: { id: true, orderNo: true, saleDate: true, totalAmount: true, status: true },
        orderBy: { id: 'desc' },
        take: 8,
      }),
    ]);
    return {
      aging,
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

  /**
   * 客户对账单（2026-09-24，客户域增强③）：期初（窗口前余额）→ 窗口内逐笔（含滚动余额）
   * → 期末。条目构造与往来下钻同源（fund 域 buildReceivableEntries），打印口径唯一。
   */
  async customerStatement(query: CustomerStatementQuery) {
    const c = await this.prisma.customer.findUnique({
      where: { id: BigInt(query.id) },
      select: { id: true, name: true, phone: true },
    });
    if (!c) {
      throw new BizException(ERR.PARTNER.CUSTOMER_NOT_FOUND, '客户不存在或已被删除');
    }
    const statement = await this.fundBalance.customerStatement(
      query.id,
      parseDate(query.startDate),
      parseDate(query.endDate),
    );
    return {
      customer: { id: Number(c.id), name: c.name, phone: c.phone },
      ...statement,
    };
  }

  async customerCreate(dto: CustomerSaveDto, operator: JwtUserPayload, ip: string): Promise<CustomerDto> {
    const row = await guardDb(
      () => this.prisma.customer.create({ data: this.toCustomerData(dto) }),
      { unique: { code: ERR.PARTNER.CUSTOMER_IN_USE, message: '客户名称已存在' } },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PARTNER,
      action: LOG_ACTIONS.CUSTOMER_CREATE,
      targetId: row.id,
      targetDesc: `客户 ${row.name}`,
      ip,
    });
    return this.toCustomerDto(row);
  }

  async customerUpdate(id: number, dto: CustomerSaveDto, operator: JwtUserPayload, ip: string): Promise<CustomerDto> {
    const before = await this.prisma.customer.findUnique({ where: { id: BigInt(id) } });
    const row = await guardDb(
      () =>
        this.prisma.customer.update({
          where: { id: BigInt(id) },
          data: {
            ...this.toCustomerData(dto),
            // status 缺省 = 不改动（启停走列表行内开关，与品牌/单位同款）
            ...(dto.status ? { status: dto.status } : {}),
          },
        }),
      {
        unique: { code: ERR.PARTNER.CUSTOMER_IN_USE, message: '客户名称已存在' },
        notFound: { code: ERR.PARTNER.CUSTOMER_NOT_FOUND, message: '客户不存在或已被删除' },
      },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PARTNER,
      action: LOG_ACTIONS.CUSTOMER_UPDATE,
      targetId: row.id,
      targetDesc: `客户 ${row.name}`,
      detail: {
        before: {
          name: before?.name,
          contact: before?.contact,
          phone: before?.phone,
          openingBalance: before?.openingBalance.toString(),
        },
        after: {
          name: row.name,
          contact: row.contact,
          phone: row.phone,
          openingBalance: row.openingBalance.toString(),
        },
      },
      ip,
    });
    return this.toCustomerDto(row);
  }

  /**
   * 客户随手建（2026-09-24，开单发现客户未建档时顺手建，与品牌 ensure 同构）：
   * 名称忽略大小写防变体重档；撞到停用客户拦截（提示先启用）；并发撞名 P2002 回读。
   */
  async customerEnsure(dto: CustomerEnsureDto, operator: JwtUserPayload, ip: string): Promise<CustomerEnsureResult> {
    const existing = await this.prisma.customer.findFirst({
      where: { name: { equals: dto.name, mode: 'insensitive' } },
    });
    if (existing) {
      if (existing.status === 'disabled') {
        throw new BizException(
          ERR.PARTNER.CUSTOMER_DISABLED,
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
        module: LOG_MODULES.PARTNER,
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
        if (row.status === 'disabled') {
          throw new BizException(
            ERR.PARTNER.CUSTOMER_DISABLED,
            `客户「${row.name}」已停用，请先在客户管理中启用后再使用`,
          );
        }
        return { id: Number(row.id), name: row.name, created: false };
      }
      throw e;
    }
  }

  async customerDelete(id: number, operator: JwtUserPayload, ip: string) {
    const row = await guardDb(
      () => this.prisma.customer.delete({ where: { id: BigInt(id) } }),
      {
        notFound: { code: ERR.PARTNER.CUSTOMER_NOT_FOUND, message: '客户不存在或已被删除' },
        // M4 起被销售单/退换货单引用（FK Restrict）
        fk: { code: ERR.PARTNER.CUSTOMER_IN_USE, message: '该客户已被单据引用，无法删除' },
      },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PARTNER,
      action: LOG_ACTIONS.CUSTOMER_DELETE,
      targetId: row.id,
      targetDesc: `客户 ${row.name}`,
      ip,
    });
    return { success: true as const };
  }

  // ---------------- 私有 ----------------

  private toSupplierDto(r: {
    id: bigint;
    name: string;
    contact: string | null;
    phone: string | null;
    address: string | null;
    email: string | null;
    wechat: string | null;
    openingBalance: DecInput;
    remark: string | null;
    createdAt: Date;
  }): SupplierDto {
    return {
      id: Number(r.id),
      name: r.name,
      contact: r.contact,
      phone: r.phone,
      address: r.address,
      email: r.email,
      wechat: r.wechat,
      openingBalance: moneyText(r.openingBalance as DecInput),
      remark: r.remark,
      createdAt: formatDateTime(r.createdAt),
    };
  }

  // create/update 共用同一份字段映射，防两处漏改不一致（status 不在此：仅 update 可改、缺省不动）
  private toCustomerData(dto: CustomerSaveDto) {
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
      openingBalance: moneyText(dto.openingBalance),
      creditLimit: dto.creditLimit != null && dec(dto.creditLimit).gt(0) ? moneyText(dto.creditLimit) : null,
      remark: dto.remark,
    };
  }

  private toCustomerDto(r: {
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
    openingBalance: DecInput;
    creditLimit: DecInput | null;
    remark: string | null;
    createdAt: Date;
  }): CustomerDto {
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
      openingBalance: moneyText(r.openingBalance as DecInput),
      creditLimit: r.creditLimit != null ? moneyText(r.creditLimit as DecInput) : null,
      remark: r.remark,
      createdAt: formatDateTime(r.createdAt),
    };
  }
}
