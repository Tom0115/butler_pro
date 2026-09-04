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
import { formatDate, formatDateTime } from '../../common/utils/date.js';
import { add, sub, round2, moneyText, dec, type DecInput } from '../../common/utils/money.js';
import { OperationLogService } from '../system/operation-log.service.js';
import { FundLedgerService } from './fund-ledger.service.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';

/**
 * 资金模块（REQUIREMENTS 3.5 / E1/E4/E5）：
 * - 收付款流水可增可改可删（删除仅管理员），任何变更后同一事务重算该往来方全部单据付款状态
 * - FIFO 核销（E5）：单据按业务日期+id 升序排队，流水按 biz_date+id 升序冲抵；
 *   单据现结流水（settle_order_no 绑定单号）优先直冲本单，不入通用队列
 * - 余额零存储（E1）：应收 = 期初 + Σ销售(含换出) − Σ退回 − Σ收款；应付同构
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
    const where = {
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
    const [rows, total] = await Promise.all([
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
    ]);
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
                amount: round2(dto.amount).toFixed(2),
                paymentMethod: dto.paymentMethod,
                bizDate: new Date(dto.bizDate),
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
          amount: round2(dto.amount).toFixed(2),
          paymentMethod: dto.paymentMethod,
          bizDate: new Date(dto.bizDate),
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

  // ---------------- 应收 / 应付（余额实时推导，E1） ----------------

  /** 应收账款：客户余额列表 */
  async receivableList(keyword?: string) {
    const customers = await this.prisma.customer.findMany({
      where: keyword ? { name: { contains: keyword } } : undefined,
      orderBy: { id: 'asc' },
    });
    const list = [];
    for (const c of customers) {
      const item = await this.receivableOf(c.id);
      list.push({ partyId: Number(c.id), partyName: c.name, ...item });
    }
    return { list };
  }

  /** 应付账款：供应商余额列表 */
  async payableList(keyword?: string) {
    const suppliers = await this.prisma.supplier.findMany({
      where: keyword ? { name: { contains: keyword } } : undefined,
      orderBy: { id: 'asc' },
    });
    const list = [];
    for (const s of suppliers) {
      const item = await this.payableOf(s.id);
      list.push({ partyId: Number(s.id), partyName: s.name, ...item });
    }
    return { list };
  }

  /** 客户应收 = 期初 + Σ销售(含换出) − Σ退回 − Σ收款 */
  private async receivableOf(customerId: bigint) {
    const c = await this.prisma.customer.findUniqueOrThrow({ where: { id: customerId } });
    const salesAgg = await this.prisma.salesOrder.aggregate({
      where: { customerId, status: 'completed' },
      _sum: { totalAmount: true },
    });
    const retAgg = await this.prisma.saleReturnOrder.aggregate({
      where: { customerId, status: 'completed' },
      _sum: { returnAmount: true },
    });
    const exAgg = await this.prisma.saleReturnOrder.aggregate({
      where: { customerId, status: 'completed' },
      _sum: { exchangeAmount: true },
    });
    const payAgg = await this.prisma.paymentRecord.aggregate({
      where: { customerId, type: 'receipt' },
      _sum: { amount: true },
    });
    const opening = c.openingBalance;
    const sales = salesAgg._sum.totalAmount ?? 0;
    const returned = retAgg._sum.returnAmount ?? 0;
    const exchanged = exAgg._sum.exchangeAmount ?? 0;
    const received = payAgg._sum.amount ?? 0;
    const accrued = add(sales, exchanged);
    return {
      openingBalance: moneyText(opening),
      accruedTotal: moneyText(accrued),
      returnTotal: moneyText(returned),
      paidTotal: moneyText(received),
      balance: moneyText(sub(sub(add(opening, accrued), returned), received)),
    };
  }

  /** 供应商应付 = 期初 + Σ入库批次(含运费) − Σ采购退货 − Σ付款 */
  private async payableOf(supplierId: bigint) {
    const s = await this.prisma.supplier.findUniqueOrThrow({ where: { id: supplierId } });
    const rcptAgg = await this.prisma.purchaseReceipt.aggregate({
      where: { supplierId, status: 'normal' },
      _sum: { totalAmount: true },
    });
    const retAgg = await this.prisma.purchaseReturnOrder.aggregate({
      where: { supplierId, status: 'completed' },
      _sum: { totalAmount: true },
    });
    const payAgg = await this.prisma.paymentRecord.aggregate({
      where: { supplierId, type: 'payment' },
      _sum: { amount: true },
    });
    const opening = s.openingBalance;
    const accrued = rcptAgg._sum.totalAmount ?? 0;
    const returned = retAgg._sum.totalAmount ?? 0;
    const paid = payAgg._sum.amount ?? 0;
    return {
      openingBalance: moneyText(opening),
      accruedTotal: moneyText(accrued),
      returnTotal: moneyText(returned),
      paidTotal: moneyText(paid),
      balance: moneyText(sub(sub(add(opening, accrued), returned), paid)),
    };
  }

  /** 客户往来下钻：期初 → 逐笔（销售/退回/换出/收款）→ 滚动余额 */
  async receivableFlow(customerId: number) {
    const c = await this.prisma.customer.findUniqueOrThrow({ where: { id: BigInt(customerId) } });
    const opening = c.openingBalance;
    type Entry = { date: Date; seq: number; kind: string; refNo: string | null; inc: DecInput; dec: DecInput };
    const entries: Entry[] = [];
    const sales = await this.prisma.salesOrder.findMany({
      where: { customerId: BigInt(customerId), status: 'completed' },
      select: { orderNo: true, totalAmount: true, saleDate: true, id: true },
    });
    for (const o of sales) {
      entries.push({ date: o.saleDate, seq: Number(o.id) * 10, kind: '销售出库', refNo: o.orderNo, inc: o.totalAmount, dec: 0 });
    }
    const returns = await this.prisma.saleReturnOrder.findMany({
      where: { customerId: BigInt(customerId), status: 'completed' },
      select: { returnNo: true, returnAmount: true, exchangeAmount: true, createdAt: true, id: true },
    });
    for (const r of returns) {
      entries.push({ date: r.createdAt, seq: Number(r.id) * 10 + 1, kind: '销售退回', refNo: r.returnNo, inc: 0, dec: r.returnAmount });
      if (dec(r.exchangeAmount).gt(0)) {
        entries.push({ date: r.createdAt, seq: Number(r.id) * 10 + 2, kind: '换出', refNo: r.returnNo, inc: r.exchangeAmount, dec: 0 });
      }
    }
    const payments = await this.prisma.paymentRecord.findMany({
      where: { customerId: BigInt(customerId), type: 'receipt' },
      select: { paymentNo: true, amount: true, bizDate: true, id: true },
    });
    for (const p of payments) {
      entries.push({ date: p.bizDate, seq: Number(p.id) * 10 + 3, kind: '收款', refNo: p.paymentNo, inc: 0, dec: p.amount });
    }
    entries.sort((a, b) => a.date.getTime() - b.date.getTime() || a.seq - b.seq);
    let balance = round2(opening);
    const flows = entries.map((e) => {
      balance = add(balance, sub(e.inc, e.dec));
      return {
        date: formatDateTime(e.date),
        kind: e.kind,
        refNo: e.refNo,
        increase: moneyText(e.inc),
        decrease: moneyText(e.dec),
        balance: moneyText(balance),
      };
    });
    return { openingBalance: moneyText(opening), flows, closingBalance: moneyText(balance) };
  }

  /** 供应商往来下钻：期初 → 入库批次/采购退货/付款 → 滚动余额 */
  async payableFlow(supplierId: number) {
    const s = await this.prisma.supplier.findUniqueOrThrow({ where: { id: BigInt(supplierId) } });
    const opening = s.openingBalance;
    type Entry = { date: Date; seq: number; kind: string; refNo: string | null; inc: DecInput; dec: DecInput };
    const entries: Entry[] = [];
    const receipts = await this.prisma.purchaseReceipt.findMany({
      where: { supplierId: BigInt(supplierId), status: 'normal' },
      select: { receiptNo: true, totalAmount: true, createdAt: true, id: true },
    });
    for (const r of receipts) {
      entries.push({ date: r.createdAt, seq: Number(r.id) * 10, kind: '采购入库', refNo: r.receiptNo, inc: r.totalAmount, dec: 0 });
    }
    const returns = await this.prisma.purchaseReturnOrder.findMany({
      where: { supplierId: BigInt(supplierId), status: 'completed' },
      select: { returnNo: true, totalAmount: true, createdAt: true, id: true },
    });
    for (const r of returns) {
      entries.push({ date: r.createdAt, seq: Number(r.id) * 10 + 1, kind: '采购退货', refNo: r.returnNo, inc: 0, dec: r.totalAmount });
    }
    const payments = await this.prisma.paymentRecord.findMany({
      where: { supplierId: BigInt(supplierId), type: 'payment' },
      select: { paymentNo: true, amount: true, bizDate: true, id: true },
    });
    for (const p of payments) {
      entries.push({ date: p.bizDate, seq: Number(p.id) * 10 + 3, kind: '付款', refNo: p.paymentNo, inc: 0, dec: p.amount });
    }
    entries.sort((a, b) => a.date.getTime() - b.date.getTime() || a.seq - b.seq);
    let balance = round2(opening);
    const flows = entries.map((e) => {
      balance = add(balance, sub(e.inc, e.dec));
      return {
        date: formatDateTime(e.date),
        kind: e.kind,
        refNo: e.refNo,
        increase: moneyText(e.inc),
        decrease: moneyText(e.dec),
        balance: moneyText(balance),
      };
    });
    return { openingBalance: moneyText(opening), flows, closingBalance: moneyText(balance) };
  }

}
