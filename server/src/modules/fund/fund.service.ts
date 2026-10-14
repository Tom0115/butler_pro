import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma-client/client.js';
import {
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
  PAYMENT_STATUS,
} from '@butler/api-contracts';
import type {
  FundLedgerQuery,
  PaymentCancelDto,
  PaymentCreateDto,
  PaymentListQuery,
} from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { isUniqueConflict, nextOrderNo } from '../../common/utils/order-no.js';
import { add, moneyText, neg, sub } from '../../common/utils/money.js';
import { formatDate, formatDateTime, parseDate } from '../../common/utils/date.js';
import {
  creditReturnsSumSql,
  creditSalesSumSql,
  debtCustomerIdsSql,
  paymentsSumSql,
} from './fund-aggregates.js';
import { OperationLogService } from '../system/operation-log.service.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';

/**
 * 资金往来（2026-10-13 最小回归——客户往来账）：
 * 现实：钱由老板在系统外收，赊账客户按"给一部分"的方式还款，单据级核销不存在。
 * 收款单只记"某客户某日给了多少钱"（客户级事实），与销售单解耦——不核销；
 * 客户余额 = Σ(赊账销售应收) − Σ(赊账退货退款) − Σ(有效收款)，全流水推导零存储
 * （与"库存 = Σ流水"同构）。只增不改：作废留痕不删。
 * 赊账单的"已结清/部分收款"为按收款先后（FIFO）的展示推定——总额永远正确，
 * 单据级状态是记账惯例不是事实（用户定稿：推定标签 + 权威余额并存）。
 */


@Injectable()
export class FundService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
  ) {}

  // ---------------- 收款单 ----------------

  async paymentCreate(dto: PaymentCreateDto, operator: JwtUserPayload, ip: string) {
    // 停用客户也放行：流失/停用客户的存量欠款仍要收（retained 同构）
    const customer = await this.prisma.customer.findUnique({
      where: { id: BigInt(dto.customerId) },
      select: { id: true, name: true },
    });
    if (!customer) throw new BizException(ERR.PARTNER.CUSTOMER_NOT_FOUND, '客户不存在或已被删除');

    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const { paymentNo, createdId } = await this.prisma.$transaction(async (tx) => {
          const paymentNo = await nextOrderNo(tx, 'payments', 'SK');
          const created = await tx.payment.create({
            data: {
              paymentNo,
              customerId: BigInt(dto.customerId),
              amount: moneyText(dto.amount),
              paymentDate: parseDate(dto.paymentDate),
              method: dto.method,
              remark: dto.remark,
              creatorId: BigInt(operator.sub),
            },
            select: { id: true },
          });
          return { paymentNo, createdId: created.id };
        });
        await this.opLog.log({
          userId: BigInt(operator.sub),
          username: operator.username,
          module: LOG_MODULES.FUND,
          action: LOG_ACTIONS.FUND_PAYMENT_CREATE,
          targetId: createdId,
          targetDesc: `收款单 ${paymentNo}`,
          detail: {
            customerName: customer.name,
            amount: moneyText(dto.amount),
            paymentDate: dto.paymentDate,
          },
          ip,
        });
        return {
          id: Number(createdId),
          paymentNo,
          customerId: dto.customerId,
          customerName: customer.name,
          status: 'completed' as const,
          amount: moneyText(dto.amount),
          paymentDate: dto.paymentDate,
          method: dto.method,
          cancelReason: null,
          remark: dto.remark,
          creatorName: operator.username,
          createdAt: formatDateTime(new Date()),
        };
      } catch (e) {
        lastErr = e;
        if (!isUniqueConflict(e)) throw e;
      }
    }
    throw lastErr;
  }

  /** 作废收款（管理员）：留痕不删，余额随之回滚（零存储推导自动生效） */
  async paymentCancel(dto: PaymentCancelDto, operator: JwtUserPayload, ip: string) {
    const row = await this.prisma.payment.findUnique({
      where: { id: BigInt(dto.id) },
      select: { status: true, paymentNo: true },
    });
    if (!row) throw new BizException(ERR.ORDER.NOT_CANCELLABLE, '收款单不存在或已被删除');
    if (row.status !== PAYMENT_STATUS.COMPLETED) {
      throw new BizException(ERR.ORDER.NOT_CANCELLABLE, '该收款单已作废');
    }
    await this.prisma.payment.update({
      where: { id: BigInt(dto.id) },
      data: {
        status: PAYMENT_STATUS.CANCELLED,
        cancelReason: dto.cancelReason,
        cancelledBy: BigInt(operator.sub),
        cancelledAt: new Date(),
      },
    });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.FUND,
      action: LOG_ACTIONS.FUND_PAYMENT_CANCEL,
      targetId: BigInt(dto.id),
      targetDesc: `收款单 ${row.paymentNo}`,
      detail: { cancelReason: dto.cancelReason },
      ip,
    });
    return { success: true as const };
  }

  /** 按客户的收款记录（往来区展示；含作废——有迹可循） */
  async paymentList(query: PaymentListQuery) {
    const [rows, total] = await Promise.all([
      this.prisma.payment.findMany({
        where: { customerId: BigInt(query.customerId) },
        include: { creator: { select: { name: true } } },
        orderBy: [{ paymentDate: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.payment.count({ where: { customerId: BigInt(query.customerId) } }),
    ]);
    return {
      list: rows.map((r) => ({
        id: Number(r.id),
        paymentNo: r.paymentNo,
        customerId: Number(r.customerId),
        customerName: '',
        status: r.status,
        amount: moneyText(r.amount),
        paymentDate: formatDate(r.paymentDate),
        method: r.method,
        cancelReason: r.cancelReason,
        remark: r.remark,
        creatorName: r.creator.name,
        createdAt: formatDateTime(r.createdAt),
      })),
      total,
    };
  }

  // ---------------- 客户往来账（余额 + FIFO 推定 + 时序） ----------------

  /** 单客户资金合计（canonical 文本）；customerIds 供列表批量取余额 */
  async balancesOf(customerIds: bigint[]): Promise<Map<number, string>> {
    if (customerIds.length === 0) return new Map();
    const [sales, returns, payments] = await Promise.all([
      this.prisma.$queryRaw<Array<{ customer_id: bigint; total: string }>>(
        creditSalesSumSql(customerIds),
      ),
      this.prisma.$queryRaw<Array<{ customer_id: bigint; total: string }>>(
        creditReturnsSumSql(customerIds),
      ),
      this.prisma.$queryRaw<Array<{ customer_id: bigint; total: string }>>(
        paymentsSumSql(customerIds),
      ),
    ]);
    const sMap = new Map(sales.map((r) => [Number(r.customer_id), r.total]));
    const rMap = new Map(returns.map((r) => [Number(r.customer_id), r.total]));
    const pMap = new Map(payments.map((r) => [Number(r.customer_id), r.total]));
    const out = new Map<number, string>();
    for (const id of customerIds.map((v) => Number(v))) {
      const balance = sub(sub(sMap.get(id) ?? '0', rMap.get(id) ?? '0'), pMap.get(id) ?? '0');
      out.set(id, moneyText(balance));
    }
    return out;
  }

  /** 「有欠款」筛选：余额 > 0 的客户 id 集 */
  async debtCustomerIds(): Promise<number[]> {
    const rows = await this.prisma.$queryRaw<Array<{ id: bigint }>>(debtCustomerIdsSql());
    return rows.map((r) => Number(r.id));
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

    const [creditSales, creditReturns, payments] = await Promise.all([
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
        select: { id: true, paymentNo: true, paymentDate: true, amount: true },
        orderBy: { id: 'asc' },
      }),
    ]);

    // 事件合并（时间升序，id 决同日序）+ 余额递推
    type Ev = { date: Date; id: bigint; kind: 'sale' | 'saleReturn' | 'payment'; refNo: string; amount: string };
    const events: Ev[] = [
      ...creditSales.map((s) => ({ date: s.saleDate, id: s.id, kind: 'sale' as const, refNo: s.orderNo, amount: moneyText(s.totalAmount) })),
      ...creditReturns.map((r) => ({ date: r.returnDate, id: r.id, kind: 'saleReturn' as const, refNo: r.returnNo, amount: moneyText(neg(r.returnAmount)) })),
      ...payments.map((p) => ({ date: p.paymentDate, id: p.id, kind: 'payment' as const, refNo: p.paymentNo, amount: moneyText(neg(p.amount)) })),
    ].sort((a, b) => (a.date.getTime() !== b.date.getTime() ? a.date.getTime() - b.date.getTime() : a.id > b.id ? 1 : -1));

    let running = '0';
    const timeline = events.map((e) => {
      running = add(running, e.amount);
      return {
        date: formatDate(e.date),
        kind: e.kind,
        refNo: e.refNo,
        amount: e.amount,
        runningBalance: moneyText(running),
        refId: Number(e.id),
      };
    });

    // FIFO 推定：负向事件按时间序抵最早未清赊账单（Decimal 全程方法运算，杜绝引用比较）
    const creditSalesAsc = [...creditSales].sort(
      (a, b) => (a.saleDate.getTime() !== b.saleDate.getTime() ? a.saleDate.getTime() - b.saleDate.getTime() : a.id > b.id ? 1 : -1),
    );
    const remaining = creditSalesAsc.map((s) => ({ id: s.id, total: s.totalAmount, rest: s.totalAmount }));
    const coverOf = new Map<string, Prisma.Decimal>();
    const negatives: Array<{ date: Date; magnitude: Prisma.Decimal }> = [
      ...creditReturns.map((r) => ({ date: r.returnDate, magnitude: r.returnAmount })),
      ...payments.map((p) => ({ date: p.paymentDate, magnitude: p.amount })),
    ].sort((a, b) => a.date.getTime() - b.date.getTime());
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
    const orders = creditSalesAsc.map((s) => {
      const coveredRaw = coverOf.get(String(s.id)) ?? zero;
      const covered = coveredRaw.gt(s.totalAmount) ? s.totalAmount : coveredRaw;
      const status = covered.gte(s.totalAmount) ? 'settled' : covered.gt(0) ? 'partial' : 'unpaid';
      return {
        id: Number(s.id),
        orderNo: s.orderNo,
        saleDate: formatDate(s.saleDate),
        totalAmount: moneyText(s.totalAmount),
        covered: moneyText(covered),
        status,
      };
    });

    const creditSalesSum = creditSales.reduce((acc, s) => add(acc, s.totalAmount), '0' as string);
    const creditReturnsSum = creditReturns.reduce((acc, r) => add(acc, r.returnAmount), '0' as string);
    const receivedSum = payments.reduce((acc, p) => add(acc, p.amount), '0' as string);
    const balance = sub(sub(creditSalesSum, creditReturnsSum), receivedSum);

    return {
      customerId: Number(customerId),
      customerName: customer.name,
      balance: moneyText(balance),
      creditSales: moneyText(creditSalesSum),
      creditReturns: moneyText(creditReturnsSum),
      received: moneyText(receivedSum),
      orders,
      events: timeline,
    };
  }
}
