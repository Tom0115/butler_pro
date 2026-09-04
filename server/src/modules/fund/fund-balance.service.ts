import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { add, sub, round2, moneyText, dec, type DecInput } from '../../common/utils/money.js';
import { formatDateTime } from '../../common/utils/date.js';

/**
 * 应收/应付余额与往来下钻（REQUIREMENTS 3.5 / E1，查询推导子域）：
 * 余额零存储（E1），全部由单据与流水实时求和：
 * - 应收 = 期初 + Σ销售(含换出) − Σ退回 − Σ收款；应付 = 期初 + Σ入库(含运费) − Σ采购退货 − Σ付款
 * - 往来下钻 = 期初 → 逐笔流水（按时间 + id 序）→ 滚动余额
 * 与 fund.service（收付款流水 CRUD）、fund-ledger.service（记账唯一入口）同模块分工。
 */
@Injectable()
export class FundBalanceService {
  constructor(private readonly prisma: PrismaService) {}

  // ---------------- 应收 / 应付余额列表 ----------------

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
    const sales = salesAgg._sum.totalAmount ?? '0';
    const returned = retAgg._sum.returnAmount ?? '0';
    const exchanged = exAgg._sum.exchangeAmount ?? '0';
    const received = payAgg._sum.amount ?? '0';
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
    const accrued = rcptAgg._sum.totalAmount ?? '0';
    const returned = retAgg._sum.totalAmount ?? '0';
    const paid = payAgg._sum.amount ?? '0';
    return {
      openingBalance: moneyText(opening),
      accruedTotal: moneyText(accrued),
      returnTotal: moneyText(returned),
      paidTotal: moneyText(paid),
      balance: moneyText(sub(sub(add(opening, accrued), returned), paid)),
    };
  }

  // ---------------- 往来下钻（期初 → 逐笔 → 滚动余额） ----------------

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
      entries.push({ date: o.saleDate, seq: Number(o.id) * 10, kind: '销售出库', refNo: o.orderNo, inc: o.totalAmount, dec: '0' });
    }
    const returns = await this.prisma.saleReturnOrder.findMany({
      where: { customerId: BigInt(customerId), status: 'completed' },
      select: { returnNo: true, returnAmount: true, exchangeAmount: true, createdAt: true, id: true },
    });
    for (const r of returns) {
      entries.push({ date: r.createdAt, seq: Number(r.id) * 10 + 1, kind: '销售退回', refNo: r.returnNo, inc: '0', dec: r.returnAmount });
      if (dec(r.exchangeAmount).gt(0)) {
        entries.push({ date: r.createdAt, seq: Number(r.id) * 10 + 2, kind: '换出', refNo: r.returnNo, inc: r.exchangeAmount, dec: '0' });
      }
    }
    const payments = await this.prisma.paymentRecord.findMany({
      where: { customerId: BigInt(customerId), type: 'receipt' },
      select: { paymentNo: true, amount: true, bizDate: true, id: true },
    });
    for (const p of payments) {
      entries.push({ date: p.bizDate, seq: Number(p.id) * 10 + 3, kind: '收款', refNo: p.paymentNo, inc: '0', dec: p.amount });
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
      entries.push({ date: r.createdAt, seq: Number(r.id) * 10, kind: '采购入库', refNo: r.receiptNo, inc: r.totalAmount, dec: '0' });
    }
    const returns = await this.prisma.purchaseReturnOrder.findMany({
      where: { supplierId: BigInt(supplierId), status: 'completed' },
      select: { returnNo: true, totalAmount: true, createdAt: true, id: true },
    });
    for (const r of returns) {
      entries.push({ date: r.createdAt, seq: Number(r.id) * 10 + 1, kind: '采购退货', refNo: r.returnNo, inc: '0', dec: r.totalAmount });
    }
    const payments = await this.prisma.paymentRecord.findMany({
      where: { supplierId: BigInt(supplierId), type: 'payment' },
      select: { paymentNo: true, amount: true, bizDate: true, id: true },
    });
    for (const p of payments) {
      entries.push({ date: p.bizDate, seq: Number(p.id) * 10 + 3, kind: '付款', refNo: p.paymentNo, inc: '0', dec: p.amount });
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
