import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { add, sub, round2, moneyText, dec, fromCents, toCents, type DecInput } from '../../common/utils/money.js';
import { formatDateTime } from '../../common/utils/date.js';
import { allocateFifo } from './fund-fifo.js';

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

  /**
   * 客户应收账龄（2026-09-24，客户 360 视图）：未收款按单据业务日期分段——
   * completed 单按 (saleDate, id) 序 FIFO 冲抵收款（现结直冲 settleOrderNo + 通用队列，
   * 与 ledger 的付款状态重算同构）；退货按时间序先冲最老未收单（Σ段 = 余额自洽）；
   * 期初欠款（>0）并入 90+（历史遗留最老）。负余额（预收）各段为 0、balance 为负。
   */
  async customerAging(customerId: number) {
    const c = await this.prisma.customer.findUniqueOrThrow({
      where: { id: BigInt(customerId) },
    });
    const orders = await this.prisma.salesOrder.findMany({
      where: { customerId: BigInt(customerId), status: 'completed' },
      select: { orderNo: true, totalAmount: true, saleDate: true, id: true },
      orderBy: [{ saleDate: 'asc' }, { id: 'asc' }],
    });
    const payments = await this.prisma.paymentRecord.findMany({
      where: { customerId: BigInt(customerId), type: 'receipt' },
      select: { amount: true, settleOrderNo: true },
    });
    const paidByKey = allocateFifo(
      orders.map((o) => ({ key: o.orderNo, total: o.totalAmount })),
      payments.map((p) => ({ amount: p.amount, directKey: p.settleOrderNo })),
    );
    // 应收条目 = 销售单未收（整数分域）+ 换出（E1 的 Σ换出挂退换单，按其时间分段——
    // 换出也是客户欠的钱）；退货池按时间序从最老条目冲减，Σ段 = 余额自洽
    const entries: Array<{ date: Date; cents: number }> = orders.map((o) => ({
      date: o.saleDate,
      cents: Math.max(0, toCents(o.totalAmount) - (paidByKey.get(o.orderNo) ?? 0)),
    }));
    const returns = await this.prisma.saleReturnOrder.findMany({
      where: { customerId: BigInt(customerId), status: 'completed' },
      select: { returnAmount: true, exchangeAmount: true, createdAt: true },
      orderBy: { id: 'asc' },
    });
    for (const r of returns) {
      const ex = toCents(r.exchangeAmount);
      if (ex > 0) entries.push({ date: r.createdAt, cents: ex });
    }
    // 期初欠款（>0）作为最老条目入池（远古日期自然落 90+ 段）：退货池从最老扣起，
    // 期初在池内才能被退货冲抵——否则 Σ段 ≠ 余额（预收的负期初不入池，余额自负数展示）
    if (dec(c.openingBalance).gt(0)) {
      entries.push({ date: new Date(0), cents: toCents(c.openingBalance) });
    }
    let returnPool = returns.reduce((acc, r) => acc + toCents(r.returnAmount), 0);
    entries.sort((a, b) => a.date.getTime() - b.date.getTime());
    for (const e of entries) {
      if (returnPool <= 0) break;
      const use = Math.min(returnPool, e.cents);
      e.cents -= use;
      returnPool -= use;
    }
    // 分段（按 saleDate 距今天数；期初并入 90+）；today 取本地零点与 date 列对齐
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const dayMs = 86_400_000;
    const buckets = { within30: 0, d31to60: 0, d61to90: 0, over90: 0 };
    for (const e of entries) {
      if (e.cents <= 0) continue;
      const days = Math.floor((today.getTime() - e.date.getTime()) / dayMs);
      if (days <= 30) buckets.within30 += e.cents;
      else if (days <= 60) buckets.d31to60 += e.cents;
      else if (days <= 90) buckets.d61to90 += e.cents;
      else buckets.over90 += e.cents;
    }
    const fmt = (cents: number) => moneyText(fromCents(cents));
    const item = await this.receivableOf(BigInt(customerId));
    return { balance: item.balance, ...Object.fromEntries(Object.entries(buckets).map(([k, v]) => [k, fmt(v)])) };
  }

  /** 供应商应付 = 期初 + Σ入库批次(含运费) − Σ采购退货 − Σ付款 */  private async payableOf(supplierId: bigint) {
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

  /** 客户往来条目构造（下钻与对账单共用）：销售/退回/换出/收款，按时间 + id 序 */
  private async buildReceivableEntries(customerId: number) {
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
    return { opening, entries };
  }

  /**
   * 客户对账单（2026-09-24，客户域增强③）：期初（窗口前余额）→ 窗口内逐笔（含滚动余额）
   * → 期末（= 当前全量余额）。打印/对账口径与下钻同源——同一份条目构造。
   */
  async customerStatement(customerId: number, startDate: Date, endDate: Date) {
    const { opening, entries } = await this.buildReceivableEntries(customerId);
    let running = round2(opening);
    // 窗口前余额 = 期初 + 窗口前全部条目净额（滚动到窗口起点）
    let openingAtWindow = running;
    const inWindow: Array<{ date: string; kind: string; refNo: string | null; increase: string; decrease: string; balance: string }> = [];
    const endExclusive = new Date(endDate);
    endExclusive.setDate(endExclusive.getDate() + 1); // endDate 为业务日期闭区间终点
    const totals = { sales: 0, returned: 0, exchanged: 0, received: 0 };
    // 期末 = 窗口结束时点余额（窗口内最后一条的滚动值；无窗口内条目 = 期初）——
    // 不是当前全量余额：窗口之后的交易不进这张单
    let closingAtWindow: number | null = null;
    for (const e of entries) {
      running = add(running, sub(e.inc, e.dec));
      const inWin = e.date >= startDate && e.date < endExclusive;
      if (inWin) {
        closingAtWindow = toCents(running);
        inWindow.push({
          date: formatDateTime(e.date).slice(0, 10),
          kind: e.kind,
          refNo: e.refNo,
          increase: moneyText(e.inc),
          decrease: moneyText(e.dec),
          balance: moneyText(running),
        });
        if (e.kind === '销售出库') totals.sales += toCents(e.inc);
        else if (e.kind === '销售退回') totals.returned += toCents(e.dec);
        else if (e.kind === '换出') totals.exchanged += toCents(e.inc);
        else if (e.kind === '收款') totals.received += toCents(e.dec);
      } else if (e.date < startDate) {
        openingAtWindow = running;
      }
    }
    const fmt = (cents: number) => moneyText(fromCents(cents));
    return {
      openingBalance: moneyText(openingAtWindow),
      closingBalance: fmt(closingAtWindow ?? toCents(openingAtWindow)),
      entries: inWindow,
      totals: {
        sales: fmt(totals.sales),
        returned: fmt(totals.returned),
        exchanged: fmt(totals.exchanged),
        received: fmt(totals.received),
      },
    };
  }

  /** 客户往来下钻：期初 → 逐笔（销售/退回/换出/收款）→ 滚动余额 */
  async receivableFlow(customerId: number) {
    const { opening, entries } = await this.buildReceivableEntries(customerId);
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
