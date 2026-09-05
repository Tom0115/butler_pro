import { Injectable } from '@nestjs/common';
import {
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
} from '@butler/api-contracts';
import type {
  PaymentCreateDto,
  PaymentDeleteDto,
  PaymentListQuery,
  PaymentUpdateDto,
} from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { guardDb } from '../../common/prisma/guard-db.js';
import { nextOrderNo, isUniqueConflict } from '../../common/utils/order-no.js';
import { formatDate, formatDateTime, parseDate } from '../../common/utils/date.js';
import { moneyText } from '../../common/utils/money.js';
import { OperationLogService } from '../system/operation-log.service.js';
import { FundLedgerService } from './fund-ledger.service.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';

/**
 * 收付款流水 CRUD（REQUIREMENTS 3.5 / E4/E5）：
 * - 流水可增可改可删（删除仅管理员），任何变更后同一事务重算该往来方全部单据付款状态
 * - FIFO 核销推导与记账唯一入口见 fund-ledger.service；余额/往来下钻见 fund-balance.service
 * - 一切金额算术经 money.ts（Decimal/整数分），禁止裸浮点加减
 */
@Injectable()
export class FundService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: FundLedgerService,
    private readonly opLog: OperationLogService,
  ) {}

  // ---------------- 收付款流水 CRUD ----------------

  async paymentList(query: PaymentListQuery) {
    // 业务日期范围（含端点）
    const dateRange =
      query.startDate != null || query.endDate != null
        ? {
            bizDate: {
              ...(query.startDate != null ? { gte: parseDate(query.startDate) } : {}),
              ...(query.endDate != null ? { lte: parseDate(query.endDate) } : {}),
            },
          }
        : {};
    const where = {
      ...dateRange,
      ...(query.type ? { type: query.type } : {}),
      ...(query.keyword
        ? {
            OR: [
              { paymentNo: { contains: query.keyword } },
              { customer: { name: { contains: query.keyword } } },
              { supplier: { name: { contains: query.keyword } } },
            ],
          }
        : {}),
    };
    const [rows, total, byMethod, totalAgg] = await Promise.all([
      this.prisma.paymentRecord.findMany({
        where,
        include: {
          customer: { select: { name: true } },
          supplier: { select: { name: true } },
          creator: { select: { name: true } },
        },
        orderBy: [{ bizDate: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.paymentRecord.count({ where }),
      // 汇总与列表同筛选口径（3.5：按支付方式/时间段汇总统计）
      this.prisma.paymentRecord.groupBy({
        by: ['paymentMethod'],
        where,
        _count: { _all: true },
        _sum: { amount: true },
        orderBy: { paymentMethod: 'asc' },
      }),
      this.prisma.paymentRecord.aggregate({ where, _count: { _all: true }, _sum: { amount: true } }),
    ]);
    const summary = {
      totalCount: totalAgg._count._all,
      totalAmount: moneyText(totalAgg._sum.amount ?? '0'),
      byMethod: byMethod.map((g) => ({
        paymentMethod: g.paymentMethod,
        count: g._count._all,
        amount: moneyText(g._sum.amount ?? '0'),
      })),
    };
    return {
      list: rows.map((r) => ({
        id: Number(r.id),
        paymentNo: r.paymentNo,
        type: r.type,
        customerId: r.customerId != null ? Number(r.customerId) : null,
        customerName: r.customer?.name ?? null,
        supplierId: r.supplierId != null ? Number(r.supplierId) : null,
        supplierName: r.supplier?.name ?? null,
        amount: moneyText(r.amount),
        paymentMethod: r.paymentMethod,
        bizDate: formatDate(r.bizDate),
        remark: r.remark,
        creatorName: r.creator.name,
        createdAt: formatDateTime(r.createdAt),
        updatedAt: formatDateTime(r.updatedAt),
      })),
      total,
      summary,
    };
  }

  async paymentCreate(dto: PaymentCreateDto, operator: JwtUserPayload, ip: string) {
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const { paymentNo } = await this.prisma.$transaction(async (tx) => {
          const prefix = dto.type === 'receipt' ? 'SK' : 'FK';
          const paymentNo = await nextOrderNo(tx, 'payment_records', prefix);
          const row = await guardDb(
            () =>
              tx.paymentRecord.create({
                data: {
                  paymentNo,
                  type: dto.type,
                  customerId: dto.type === 'receipt' && dto.customerId != null ? BigInt(dto.customerId) : null,
                  supplierId: dto.type === 'payment' && dto.supplierId != null ? BigInt(dto.supplierId) : null,
                  amount: moneyText(dto.amount),
                  paymentMethod: dto.paymentMethod,
                  bizDate: parseDate(dto.bizDate),
                  remark: dto.remark,
                  creatorId: BigInt(operator.sub),
                },
              }),
            { unique: { code: ERR.SYSTEM.DATA_CONFLICT, message: '单号生成冲突，请重试' } },
          );
          // 重算该往来方全部单据付款状态（E5，同事务）
          if (dto.type === 'receipt' && dto.customerId != null) {
            await this.ledger.recalcCustomerOrders(tx, dto.customerId);
          }
          if (dto.type === 'payment' && dto.supplierId != null) {
            await this.ledger.recalcSupplierOrders(tx, dto.supplierId);
          }
          return { paymentNo, rowId: row.id };
        });
        await this.opLog.log({
          userId: BigInt(operator.sub),
          username: operator.username,
          module: LOG_MODULES.FUND,
          action: LOG_ACTIONS.PAYMENT_CREATE,
          targetDesc: `${dto.type === 'receipt' ? '收款' : '付款'}单 ${paymentNo}`,
          detail: { amount: dto.amount, method: dto.paymentMethod, bizDate: dto.bizDate },
          ip,
        });
        return { paymentNo };
      } catch (e) {
        lastErr = e;
        if (!isUniqueConflict(e)) throw e;
      }
    }
    throw lastErr;
  }

  async paymentUpdate(dto: PaymentUpdateDto, operator: JwtUserPayload, ip: string) {
    await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: bigint; type: string; customer_id: bigint | null; supplier_id: bigint | null; updated_at: Date }>>`
        SELECT id, type::text AS type, customer_id, supplier_id, updated_at
        FROM payment_records WHERE id = ${BigInt(dto.id)} FOR UPDATE
      `;
      if (rows.length === 0) throw new BizException(ERR.ORDER.NOT_EDITABLE, '收付款记录不存在');
      const old = rows[0];
      if (formatDateTime(old.updated_at) !== dto.expectedUpdatedAt) {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '记录已被他人修改，请刷新后重试');
      }
      const customerId = dto.type === 'receipt' && dto.customerId != null ? BigInt(dto.customerId) : null;
      const supplierId = dto.type === 'payment' && dto.supplierId != null ? BigInt(dto.supplierId) : null;
      await tx.paymentRecord.update({
        where: { id: BigInt(dto.id) },
        data: {
          customerId,
          supplierId,
          amount: moneyText(dto.amount),
          paymentMethod: dto.paymentMethod,
          bizDate: parseDate(dto.bizDate),
          remark: dto.remark,
        },
      });
      // 新旧往来方都要重算（可能换了对象）
      if (old.customer_id != null) await this.ledger.recalcCustomerOrders(tx, Number(old.customer_id));
      if (old.supplier_id != null) await this.ledger.recalcSupplierOrders(tx, Number(old.supplier_id));
      if (customerId != null) await this.ledger.recalcCustomerOrders(tx, Number(customerId));
      if (supplierId != null) await this.ledger.recalcSupplierOrders(tx, Number(supplierId));
    });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.FUND,
      action: LOG_ACTIONS.PAYMENT_UPDATE,
      targetId: BigInt(dto.id),
      targetDesc: `收付款记录 ${dto.id}`,
      detail: { amount: dto.amount, method: dto.paymentMethod, bizDate: dto.bizDate },
      ip,
    });
    return { success: true as const };
  }

  /** 删除仅管理员（E4）；删除后重算该往来方单据状态 */
  async paymentDelete(dto: PaymentDeleteDto, operator: JwtUserPayload, ip: string) {
    await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ type: string; customer_id: bigint | null; supplier_id: bigint | null }>>`
        SELECT type::text AS type, customer_id, supplier_id FROM payment_records WHERE id = ${BigInt(dto.id)} FOR UPDATE
      `;
      if (rows.length === 0) throw new BizException(ERR.ORDER.NOT_EDITABLE, '收付款记录不存在或已被删除');
      await tx.paymentRecord.delete({ where: { id: BigInt(dto.id) } });
      const old = rows[0];
      if (old.customer_id != null) await this.ledger.recalcCustomerOrders(tx, Number(old.customer_id));
      if (old.supplier_id != null) await this.ledger.recalcSupplierOrders(tx, Number(old.supplier_id));
    });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.FUND,
      action: LOG_ACTIONS.PAYMENT_DELETE,
      targetId: BigInt(dto.id),
      targetDesc: `收付款记录 ${dto.id}`,
      ip,
    });
    return { success: true as const };
  }
}
