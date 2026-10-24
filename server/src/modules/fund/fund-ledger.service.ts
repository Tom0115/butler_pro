import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma-client/client.js';
import { ERR } from '@butler/api-contracts';
import type { FundLedgerQuery, FundStatementQuery } from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { add, moneyText, neg, sub } from '../../common/utils/money.js';
import { formatDate } from '../../common/utils/date.js';
import {
  creditReturnsSumSql,
  creditSalesSumSql,
  debtCustomerIdsSql,
  openingDebtsSumSql,
  paymentsSumSql,
} from './fund-aggregates.js';

/**
 * 客户往来账（2026-10-24 从 fund.service 拆出）：余额全流水推导零存储（与"库存 = Σ流水"
 * 同构，差异即 bug）——余额 = Σ(赊账销售应收) − Σ(赊账退货退款) − Σ(收款 + 收款优惠)
 * + Σ(期初欠款)。赊账单的"已结清/部分收款"为按收款先后（FIFO）的展示推定——总额永远
 * 正确，单据级状态是记账惯例不是事实（用户定稿：推定标签 + 权威余额并存）。
 * balancesOf/debtCustomerIds 供客户列表批量推导（partner 模块消费）。
 */
@Injectable()
export class FundLedgerService {
  constructor(private readonly prisma: PrismaService) {}

  /** 单客户资金合计（canonical 文本）；customerIds 供列表批量取余额 */
  async balancesOf(customerIds: bigint[]): Promise<Map<number, string>> {
    if (customerIds.length === 0) return new Map();
    const [sales, returns, payments, openings] = await Promise.all([
      this.prisma.$queryRaw<Array<{ customer_id: bigint; total: string }>>(
        creditSalesSumSql(customerIds),
      ),
      this.prisma.$queryRaw<Array<{ customer_id: bigint; total: string }>>(
        creditReturnsSumSql(customerIds),
      ),
      this.prisma.$queryRaw<Array<{ customer_id: bigint; total: string }>>(
        paymentsSumSql(customerIds),
      ),
      this.prisma.$queryRaw<Array<{ customer_id: bigint; total: string }>>(
        openingDebtsSumSql(customerIds),
      ),
    ]);
    const sMap = new Map(sales.map((r) => [Number(r.customer_id), r.total]));
    const rMap = new Map(returns.map((r) => [Number(r.customer_id), r.total]));
    const pMap = new Map(payments.map((r) => [Number(r.customer_id), r.total]));
    const oMap = new Map(openings.map((r) => [Number(r.customer_id), r.total]));
    const out = new Map<number, string>();
    for (const id of customerIds.map((v) => Number(v))) {
      // 余额 = (应收 − 退货 − 收款−优惠) + 期初
      const balance = add(
        sub(sub(sMap.get(id) ?? '0', rMap.get(id) ?? '0'), pMap.get(id) ?? '0'),
        oMap.get(id) ?? '0',
      );
      out.set(id, moneyText(balance));
    }
    return out;
  }

  /** 「有欠款」筛选：余额 > 0 的客户 id 集 */
  async debtCustomerIds(): Promise<number[]> {
    const rows = await this.prisma.$queryRaw<Array<{ id: bigint }>>(debtCustomerIdsSql());
    return rows.map((r) => Number(r.id));
  }

  /** 往来事件统一收集（customerLedger / customerStatement 共用；时间升序、id 决同日序）。
   *  带符号发生额：赊账销售 + / 赊账退货 − / 收款 −(实收+优惠) / 期初 + */
  private async collectFundsEvents(customerId: bigint) {
    const [creditSales, creditReturns, payments, openings] = await Promise.all([
      this.prisma.salesOrder.findMany({
        where: { customerId, status: 'completed', settlement: 'credit' },
        select: { id: true, orderNo: true, saleDate: true, totalAmount: true },
        orderBy: { id: 'asc' },
      }),
      this.prisma.saleReturnOrder.findMany({
        where: { customerId, status: 'completed', settlement: 'credit' },
        select: { id: true, returnNo: true, returnDate: true, returnAmount: true },
        orderBy: { id: 'asc' },
      }),
      this.prisma.payment.findMany({
        where: { customerId, status: 'completed' },
        select: { id: true, paymentNo: true, paymentDate: true, amount: true, writeOffAmount: true, method: true },
        orderBy: { id: 'asc' },
      }),
      this.prisma.openingDebt.findMany({
        where: { customerId, status: 'completed' },
        select: { id: true, debtNo: true, debtDate: true, amount: true },
        orderBy: { id: 'asc' },
      }),
    ]);
    type Ev = {
      date: Date;
      id: bigint;
      kind: 'sale' | 'saleReturn' | 'payment' | 'opening';
      refNo: string;
      refId: number;
      amount: Prisma.Decimal;
      /** 收款实收（不含优惠；仅 payment 有值） */
      payAmount: Prisma.Decimal | null;
      /** 收款优惠（仅 payment 有值） */
      off: Prisma.Decimal | null;
      /** 收款方式文本快照（仅 payment） */
      method: string | null;
    };
    const events: Ev[] = [
      ...creditSales.map((s) => ({ date: s.saleDate, id: s.id, kind: 'sale' as const, refNo: s.orderNo, refId: Number(s.id), amount: s.totalAmount, payAmount: null, off: null, method: null })),
      ...creditReturns.map((r) => ({ date: r.returnDate, id: r.id, kind: 'saleReturn' as const, refNo: r.returnNo, refId: Number(r.id), amount: neg(r.returnAmount), payAmount: null, off: null, method: null })),
      ...payments.map((p) => ({ date: p.paymentDate, id: p.id, kind: 'payment' as const, refNo: p.paymentNo, refId: Number(p.id), amount: neg(p.amount.add(p.writeOffAmount)), payAmount: p.amount, off: p.writeOffAmount, method: p.method })),
      ...openings.map((o) => ({ date: o.debtDate, id: o.id, kind: 'opening' as const, refNo: o.debtNo, refId: Number(o.id), amount: o.amount, payAmount: null, off: null, method: null })),
    ].sort((a, b) => (a.date.getTime() !== b.date.getTime() ? a.date.getTime() - b.date.getTime() : a.id > b.id ? 1 : -1));
    return events;
  }

  /** 客户往来账：余额 + 赊账单 FIFO 推定状态 + 时序（抽屉资金区一次拉齐）。
   *  FIFO：退货与收款按时间先后抵最早未清的赊账单——记账惯例非事实，总额永远正确 */
  async customerLedger(query: FundLedgerQuery) {
    const customerId = BigInt(query.customerId);
    const customer = await this.prisma.customer.findUnique({
      where: { id: customerId },
      select: { name: true },
    });
    if (!customer) throw new BizException(ERR.PARTNER.CUSTOMER_NOT_FOUND, '客户不存在或已被删除');

    const events = await this.collectFundsEvents(customerId);

    let running = '0';
    const timeline = events.map((e) => {
      running = add(running, moneyText(e.amount));
      return {
        date: formatDate(e.date),
        kind: e.kind,
        refNo: e.refNo,
        amount: moneyText(e.amount),
        runningBalance: moneyText(running),
        refId: e.refId,
      };
    });

    // FIFO 推定：负向事件按时间序抵最早未清赊账单（Decimal 全程方法运算，杜绝引用比较）。
    // 收款的抵扣力度 = 实收 + 优惠（真金与让利都冲欠款）
    const saleEvents = events.filter((e) => e.kind === 'sale');
    const remaining = saleEvents.map((e) => ({ id: e.id, total: e.amount, rest: e.amount }));
    const coverOf = new Map<string, Prisma.Decimal>();
    const negatives = events
      .filter((e) => e.amount.lt(0))
      .map((e) => ({ date: e.date, magnitude: e.amount.neg() }))
      .sort((a, b) => a.date.getTime() - b.date.getTime());
    const zero = new Prisma.Decimal(0);
    for (const n of negatives) {
      let left = n.magnitude;
      for (const s of remaining) {
        if (left.lte(0) || s.rest.lte(0)) continue;
        const use = s.rest.lte(left) ? s.rest : left;
        s.rest = s.rest.minus(use);
        left = left.minus(use);
        coverOf.set(String(s.id), (coverOf.get(String(s.id)) ?? zero).plus(use));
      }
    }
    const orders = saleEvents.map((e) => {
      const coveredRaw = coverOf.get(String(e.id)) ?? zero;
      const covered = coveredRaw.gt(e.amount) ? e.amount : coveredRaw;
      const status = covered.gte(e.amount) ? 'settled' : covered.gt(0) ? 'partial' : 'unpaid';
      return {
        id: Number(e.id),
        orderNo: e.refNo,
        saleDate: formatDate(e.date),
        totalAmount: moneyText(e.amount),
        covered: moneyText(covered),
        status,
      };
    });

    const creditSalesSum = saleEvents.reduce((acc, e) => add(acc, moneyText(e.amount)), '0' as string);
    const creditReturnsSum = events
      .filter((e) => e.kind === 'saleReturn')
      .reduce((acc, e) => add(acc, moneyText(e.amount.neg())), '0' as string);
    const receivedSum = events
      .filter((e) => e.kind === 'payment')
      .reduce((acc, e) => add(acc, moneyText(e.payAmount ?? '0')), '0' as string);
    const writeOffSum = events
      .filter((e) => e.kind === 'payment')
      .reduce((acc, e) => add(acc, moneyText(e.off ?? '0')), '0' as string);
    const openingSum = events
      .filter((e) => e.kind === 'opening')
      .reduce((acc, e) => add(acc, moneyText(e.amount)), '0' as string);
    // 余额 = 应收 − 退货 − 收款 − 优惠 + 期初
    const balance = add(sub(sub(sub(creditSalesSum, creditReturnsSum), receivedSum), writeOffSum), openingSum);

    return {
      customerId: Number(customerId),
      customerName: customer.name,
      balance: moneyText(balance),
      creditSales: moneyText(creditSalesSum),
      creditReturns: moneyText(creditReturnsSum),
      received: moneyText(receivedSum),
      totalWriteOff: moneyText(writeOffSum),
      totalOpening: moneyText(openingSum),
      orders,
      events: timeline,
    };
  }

  /** 客户对账单（期间对账工作台/打印票样）：期初 = 窗前全部流水 + 窗内期初欠款并入（不进
   *  明细行，保证任意窗口六格恒等式闭合）；rows = 窗内单据行分页切片（管家婆式列：应收/
   *  实收/优惠/欠款增量 + 逐笔递推），includeItems 时装配商品明细行（退货行数量/金额为负）；
   *  汇总分项 = 全窗口径（非当前页），期末 = 期初 + 赊账 − 退货 − 收款 − 优惠 */
  async customerStatement(query: FundStatementQuery) {
    const customerId = BigInt(query.customerId);
    const customer = await this.prisma.customer.findUnique({
      where: { id: customerId },
      select: { name: true },
    });
    if (!customer) throw new BizException(ERR.PARTNER.CUSTOMER_NOT_FOUND, '客户不存在或已被删除');

    const events = await this.collectFundsEvents(customerId);
    let opening = new Prisma.Decimal(0);
    const inWindow: Array<{ date: Date; id: bigint; kind: 'sale' | 'saleReturn' | 'payment'; refNo: string; refId: number; amount: Prisma.Decimal; payAmount: Prisma.Decimal | null; off: Prisma.Decimal | null; method: string | null; receivable: Prisma.Decimal }> = [];
    for (const e of events) {
      const d = formatDate(e.date);
      if (d < query.dateFrom) {
        opening = opening.add(e.amount);
      } else if (d <= query.dateTo) {
        // 窗内期初欠款并入期初余额（明细不单列），其余进明细
        if (e.kind === 'opening') {
          opening = opening.add(e.amount);
        } else {
          // 应收金额：销售 = 价税合计应收（事件金额即 totalAmount）/ 退货 = 退款金额 / 收款 = 0
          const receivable = e.kind === 'sale' ? e.amount : e.kind === 'saleReturn' ? e.amount.neg() : new Prisma.Decimal(0);
          inWindow.push({ date: e.date, id: e.id, kind: e.kind, refNo: e.refNo, refId: e.refId, amount: e.amount, payAmount: e.payAmount, off: e.off, method: e.method, receivable });
        }
      }
    }

    let totalSale = new Prisma.Decimal(0);
    let totalReturn = new Prisma.Decimal(0);
    let totalPay = new Prisma.Decimal(0);
    let totalOff = new Prisma.Decimal(0);
    let running = opening;
    const allRows = inWindow.map((e) => {
      running = running.add(e.amount);
      if (e.kind === 'sale') totalSale = totalSale.add(e.amount);
      if (e.kind === 'saleReturn') totalReturn = totalReturn.add(e.amount.neg());
      if (e.kind === 'payment') {
        totalPay = totalPay.add(e.payAmount ?? new Prisma.Decimal(0));
        totalOff = totalOff.add(e.off ?? new Prisma.Decimal(0));
      }
      const abstract =
        e.kind === 'payment'
          ? (e.method ? `${e.method}收款` : '收款') + (e.off && e.off.gt(0) ? `（含优惠 ${moneyText(e.off)}）` : '')
          : e.kind === 'sale'
            ? '销售单赊账应收'
            : '退货冲减';
      return {
        date: formatDate(e.date),
        kind: e.kind,
        refNo: e.refNo,
        abstract,
        receivable: moneyText(e.receivable),
        received: moneyText(e.kind === 'payment' ? (e.payAmount ?? new Prisma.Decimal(0)) : new Prisma.Decimal(0)),
        writeOff: moneyText(e.kind === 'payment' ? (e.off ?? new Prisma.Decimal(0)) : new Prisma.Decimal(0)),
        amount: moneyText(e.amount),
        balance: moneyText(running),
        refId: e.refId,
      };
    });

    const total = allRows.length;
    const pageRows = allRows.slice((query.page - 1) * query.pageSize, (query.page - 1) * query.pageSize + query.pageSize);

    // 商品明细装配（includeItems）：页内销售/退货行批量取明细快照；退货行数量/金额为负
    let itemMap: Map<string, Array<{ productName: string; spec: string | null; unitName: string | null; qty: string; price: string; amount: string }>> | undefined;
    if (query.includeItems) {
      const saleIds = pageRows.filter((e) => e.kind === 'sale').map((e) => BigInt(e.refId));
      const returnIds = pageRows.filter((e) => e.kind === 'saleReturn').map((e) => BigInt(e.refId));
      const [saleItems, returnItems] = await Promise.all([
        saleIds.length > 0
          ? this.prisma.salesOrderItem.findMany({
              where: { salesOrderId: { in: saleIds } },
              select: { salesOrderId: true, productName: true, spec: true, unitName: true, qty: true, unitPrice: true, amount: true, taxAmount: true },
              orderBy: { id: 'asc' },
            })
          : Promise.resolve([]),
        returnIds.length > 0
          ? this.prisma.saleReturnItem.findMany({
              where: { returnOrderId: { in: returnIds } },
              select: { returnOrderId: true, productName: true, spec: true, unitName: true, qty: true, unitPrice: true, amount: true, taxAmount: true },
              orderBy: { id: 'asc' },
            })
          : Promise.resolve([]),
      ]);
      itemMap = new Map();
      for (const i of saleItems) {
        const key = `sale-${i.salesOrderId}`;
        const list = itemMap.get(key) ?? [];
        list.push({ productName: i.productName ?? '', spec: i.spec, unitName: i.unitName, qty: moneyText(i.qty), price: moneyText(i.unitPrice), amount: moneyText(i.amount.add(i.taxAmount)) });
        itemMap.set(key, list);
      }
      for (const i of returnItems) {
        const key = `saleReturn-${i.returnOrderId}`;
        const list = itemMap.get(key) ?? [];
        list.push({ productName: i.productName ?? '', spec: i.spec, unitName: i.unitName, qty: moneyText(neg(i.qty)), price: moneyText(i.unitPrice), amount: moneyText(neg(i.amount.add(i.taxAmount))) });
        itemMap.set(key, list);
      }
    }

    const rows = pageRows.map((e) => ({
      date: e.date,
      kind: e.kind,
      refNo: e.refNo,
      abstract: e.abstract,
      receivable: e.receivable,
      received: e.received,
      writeOff: e.writeOff,
      amount: e.amount,
      balance: e.balance,
      refId: e.refId,
      ...(itemMap ? { items: itemMap.get(`${e.kind}-${e.refId}`) ?? [] } : {}),
    }));
    const closing = opening.add(totalSale).sub(totalReturn).sub(totalPay).sub(totalOff);

    return {
      customerId: Number(customerId),
      customerName: customer.name,
      dateFrom: query.dateFrom,
      dateTo: query.dateTo,
      openingBalance: moneyText(opening),
      totalSale: moneyText(totalSale),
      totalReturn: moneyText(totalReturn),
      totalPay: moneyText(totalPay),
      totalWriteOff: moneyText(totalOff),
      closingBalance: moneyText(closing),
      total,
      rows,
    };
  }
}
