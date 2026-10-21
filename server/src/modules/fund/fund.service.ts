import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma-client/client.js';
import {
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
  OPENING_DEBT_STATUS,
  PAYMENT_STATUS,
} from '@butler/api-contracts';
import type {
  FundLedgerQuery,
  FundStatementQuery,
  OpeningDebtCancelDto,
  OpeningDebtCreateDto,
  OpeningDebtListQuery,
  PaymentCancelDto,
  PaymentCreateDto,
  PaymentListQuery,
  PaymentUpdateDto,
} from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { guardDb } from '../../common/prisma/guard-db.js';
import { isUniqueConflict, nextOrderNo } from '../../common/utils/order-no.js';
import { add, moneyText, neg, sub } from '../../common/utils/money.js';
import { formatDate, formatDateTime, parseDate } from '../../common/utils/date.js';
import {
  creditReturnsSumSql,
  creditSalesSumSql,
  debtCustomerIdsSql,
  openingDebtsSumSql,
  paymentsSumSql,
} from './fund-aggregates.js';
import { OperationLogService } from '../system/operation-log.service.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';

/**
 * 资金往来（2026-10-13 最小回归——客户往来账；2026-10-15 页面化 + 上生产补齐）：
 * 现实：钱由老板在系统外收，赊账客户按"给一部分"的方式还款，单据级核销不存在。
 * 收款单只记"某客户某日给了多少钱、让利多少"（客户级事实），与销售单解耦——不核销；
 * 客户余额 = Σ(赊账销售应收) − Σ(赊账退货退款) − Σ(收款 + 收款优惠) + Σ(期初欠款)，
 * 全流水推导零存储（与"库存 = Σ流水"同构）。未作废随时可编辑（铁律 10；改即生效
 * 无需冲正——余额全流水推导自动纠偏）；作废留痕不删。乐观锁 B3。
 * 收款单 writeOffAmount = 优惠/减免（抹零/让利清账，非负；退款单不带）；
 * 期初欠款（QC 单号）= 系统上线时存量老账建账，仅管理员。
 * 赊账单的"已结清/部分收款"为按收款先后（FIFO）的展示推定——总额永远正确，
 * 单据级状态是记账惯例不是事实（用户定稿：推定标签 + 权威余额并存）。
 */

const paymentInclude = {
  creator: { select: { name: true } },
  customer: { select: { name: true } },
} satisfies Prisma.PaymentInclude;

type PaymentRow = Prisma.PaymentGetPayload<{ include: typeof paymentInclude }>;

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
              writeOffAmount: moneyText(dto.writeOffAmount ?? '0'),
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
            writeOffAmount: moneyText(dto.writeOffAmount ?? '0'),
            paymentDate: dto.paymentDate,
          },
          ip,
        });
        return this.paymentDetail(Number(createdId));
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
      select: { status: true, version: true, paymentNo: true },
    });
    if (!row) throw new BizException(ERR.ORDER.NOT_CANCELLABLE, '收款单不存在或已被删除');
    if (row.status !== PAYMENT_STATUS.COMPLETED) {
      throw new BizException(ERR.ORDER.NOT_CANCELLABLE, '该收款单已作废');
    }
    // 作废也要推进 version（2026-10-21 审计补口）：编辑与作废并发时编辑方 CAS 必须能感知
    // 作废，两者共用同一条 version 链（否则新内容会写进已作废的单据）。
    await guardDb(
      () =>
        this.prisma.payment.update({
          where: { id: BigInt(dto.id), version: row.version },
          data: {
            status: PAYMENT_STATUS.CANCELLED,
            cancelReason: dto.cancelReason,
            cancelledBy: BigInt(operator.sub),
            cancelledAt: new Date(),
            version: { increment: 1 },
          },
        }),
      {
        context: 'paymentCancel',
        notFound: { code: ERR.ORDER.NOT_CANCELLABLE, message: '单据已被他人修改，请刷新后重试' },
      },
    );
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

  /** 编辑收款（铁律 10：未作废随时可改，改即生效——余额全流水推导自动纠偏；
   *  可改挂客户 = 记错客户的纠错场景。乐观锁 B3 与进货/销售编辑同口径） */
  async paymentUpdate(dto: PaymentUpdateDto, operator: JwtUserPayload, ip: string) {
    const customer = await this.prisma.customer.findUnique({
      where: { id: BigInt(dto.customerId) },
      select: { id: true, name: true },
    });
    if (!customer) throw new BizException(ERR.PARTNER.CUSTOMER_NOT_FOUND, '客户不存在或已被删除');

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.payment.findUnique({
        where: { id: BigInt(dto.id) },
        select: { status: true, version: true, paymentNo: true },
      });
      if (!row) throw new BizException(ERR.ORDER.NOT_EDITABLE, '收款单不存在或已被删除');
      if (row.status !== PAYMENT_STATUS.COMPLETED) {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '仅未作废的收款单可编辑');
      }
      // 乐观锁 = version CAS（2026-10-21 审计收口，与销售/进货编辑同口径）。
      // 本路径无 FOR UPDATE：快路径比对只为文案，正确性由下方 CAS 写入保证（铁律 13）。
      if (row.version !== dto.expectedVersion) {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '单据已被他人修改，请刷新后重试');
      }
      return guardDb(
        () =>
          tx.payment.update({
            where: { id: BigInt(dto.id), version: dto.expectedVersion },
            data: {
              customerId: BigInt(dto.customerId),
              amount: moneyText(dto.amount),
              writeOffAmount: moneyText(dto.writeOffAmount ?? '0'),
              paymentDate: parseDate(dto.paymentDate),
              method: dto.method,
              remark: dto.remark,
              version: { increment: 1 },
            },
            include: paymentInclude,
          }),
        {
          context: 'paymentUpdate',
          notFound: {
            code: ERR.ORDER.NOT_EDITABLE,
            message: '单据已被他人修改，请刷新后重试',
          },
        },
      );
    });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.FUND,
      action: LOG_ACTIONS.FUND_PAYMENT_UPDATE,
      targetId: BigInt(dto.id),
      targetDesc: `收款单 ${updated.paymentNo}`,
      detail: {
        customerName: customer.name,
        amount: moneyText(dto.amount),
        writeOffAmount: moneyText(dto.writeOffAmount ?? '0'),
        paymentDate: dto.paymentDate,
        expectedVersion: dto.expectedVersion,
      },
      ip,
    });
    return this.toDto(updated);
  }

  /** 收款单详情（列表/抽屉/开单页编辑回填共用；create 亦经此单源返回） */
  async paymentDetail(id: number) {
    const row = await this.prisma.payment.findUnique({
      where: { id: BigInt(id) },
      include: paymentInclude,
    });
    if (!row) throw new BizException(ERR.ORDER.NOT_EDITABLE, '收款单不存在或已被删除');
    return this.toDto(row);
  }

  /** 收款单流水分页（2026-10-15 页面化：全店流水 + 客户/关键词/日期窗/隐藏作废筛选；
   *  含作废单——有迹可循；表尾合计 = 当前筛选全量，非当前页） */
  async paymentList(query: PaymentListQuery) {
    const dateRange = {
      ...(query.dateFrom ? { gte: parseDate(query.dateFrom) } : {}),
      ...(query.dateTo ? { lte: parseDate(query.dateTo) } : {}),
    };
    const keyword = query.keyword?.trim();
    const where = {
      ...(query.customerId != null ? { customerId: BigInt(query.customerId) } : {}),
      ...(query.hideCancelled ? { status: { not: PAYMENT_STATUS.CANCELLED } } : {}),
      ...(Object.keys(dateRange).length > 0 ? { paymentDate: dateRange } : {}),
      ...(keyword
        ? {
            OR: [
              { paymentNo: { contains: keyword, mode: 'insensitive' as const } },
              { customer: { name: { contains: keyword, mode: 'insensitive' as const } } },
              { remark: { contains: keyword, mode: 'insensitive' as const } },
              { method: { contains: keyword, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };
    const [rows, total, incomeAgg, refundAgg, writeOffAgg, methodGroups] = await Promise.all([
      this.prisma.payment.findMany({
        where,
        include: paymentInclude,
        orderBy: [{ paymentDate: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.payment.count({ where }),
      this.prisma.payment.aggregate({ where: { ...where, amount: { gt: 0 } }, _sum: { amount: true } }),
      this.prisma.payment.aggregate({ where: { ...where, amount: { lt: 0 } }, _sum: { amount: true } }),
      // 优惠合计不限收款方向：纯减免单（amount=0）的让利也是真减免；负收款单校验层禁带优惠
      this.prisma.payment.aggregate({ where: { ...where, amount: { gte: 0 } }, _sum: { writeOffAmount: true } }),
      // 按方式日结（2026-10-15）：当前筛选集的正收款按方式文本分组（方式是录入快照，
      // 口径靠开单页预设下拉保证；金额降序）
      this.prisma.payment.groupBy({
        by: ['method'],
        where: { ...where, amount: { gt: 0 } },
        _sum: { amount: true },
      }),
    ]);
    const byMethod = methodGroups
      .map((g) => ({ method: g.method, sum: g._sum.amount ?? new Prisma.Decimal(0) }))
      .sort((a, b) => (a.sum.gt(b.sum) ? -1 : 1));
    return {
      list: rows.map((r) => this.toDto(r)),
      total,
      totals: [
        { label: '笔数', value: String(total) },
        { label: '收款', value: moneyText(incomeAgg._sum.amount ?? '0') },
        { label: '退款', value: moneyText(neg(refundAgg._sum.amount ?? '0')) },
        { label: '优惠', value: moneyText(writeOffAgg._sum.writeOffAmount ?? '0') },
        ...byMethod.map((g) => ({ label: g.method ?? '未注明', value: moneyText(g.sum) })),
      ],
    };
  }

  private toDto(row: PaymentRow) {
    return {
      id: Number(row.id),
      paymentNo: row.paymentNo,
      customerId: Number(row.customerId),
      customerName: row.customer.name,
      status: row.status,
      amount: moneyText(row.amount),
      writeOffAmount: moneyText(row.writeOffAmount),
      paymentDate: formatDate(row.paymentDate),
      method: row.method,
      cancelReason: row.cancelReason,
      remark: row.remark,
      creatorName: row.creator.name,
      createdAt: formatDateTime(row.createdAt),
      updatedAt: formatDateTime(row.updatedAt),
      // 并发令牌原样下发（不格式化）：编辑时回传，服务端 CAS 比较
      version: row.version,
      canEdit: row.status === PAYMENT_STATUS.COMPLETED,
      canCancel: row.status === PAYMENT_STATUS.COMPLETED,
    };
  }

  // ---------------- 客户往来账（余额 + FIFO 推定 + 时序） ----------------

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

  // ---------------- 期初欠款（QC 单号，仅管理员 fund.opening） ----------------

  /** 录期初欠款：存量老账建账（余额恒等式正项）；停用客户也放行（老账客户多已停用） */
  async openingCreate(dto: OpeningDebtCreateDto, operator: JwtUserPayload, ip: string) {
    const customer = await this.prisma.customer.findUnique({
      where: { id: BigInt(dto.customerId) },
      select: { id: true, name: true },
    });
    if (!customer) throw new BizException(ERR.PARTNER.CUSTOMER_NOT_FOUND, '客户不存在或已被删除');

    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const { debtNo, createdId } = await this.prisma.$transaction(async (tx) => {
          const debtNo = await nextOrderNo(tx, 'opening_debts', 'QC');
          const created = await tx.openingDebt.create({
            data: {
              debtNo,
              customerId: BigInt(dto.customerId),
              amount: moneyText(dto.amount),
              debtDate: parseDate(dto.debtDate),
              remark: dto.remark,
              creatorId: BigInt(operator.sub),
            },
            select: { id: true },
          });
          return { debtNo, createdId: created.id };
        });
        await this.opLog.log({
          userId: BigInt(operator.sub),
          username: operator.username,
          module: LOG_MODULES.FUND,
          action: LOG_ACTIONS.FUND_OPENING_CREATE,
          targetId: createdId,
          targetDesc: `期初欠款 ${debtNo}`,
          detail: { customerName: customer.name, amount: moneyText(dto.amount), debtDate: dto.debtDate },
          ip,
        });
        return this.openingDetail(Number(createdId));
      } catch (e) {
        lastErr = e;
        if (!isUniqueConflict(e)) throw e;
      }
    }
    throw lastErr;
  }

  /** 作废期初（管理员）：留痕不删，余额随之回滚 */
  async openingCancel(dto: OpeningDebtCancelDto, operator: JwtUserPayload, ip: string) {
    const row = await this.prisma.openingDebt.findUnique({
      where: { id: BigInt(dto.id) },
      select: { status: true, debtNo: true },
    });
    if (!row) throw new BizException(ERR.ORDER.NOT_CANCELLABLE, '期初欠款不存在或已被删除');
    if (row.status !== OPENING_DEBT_STATUS.COMPLETED) {
      throw new BizException(ERR.ORDER.NOT_CANCELLABLE, '该期初欠款已作废');
    }
    await this.prisma.openingDebt.update({
      where: { id: BigInt(dto.id) },
      data: {
        status: OPENING_DEBT_STATUS.CANCELLED,
        cancelReason: dto.cancelReason,
        cancelledBy: BigInt(operator.sub),
        cancelledAt: new Date(),
      },
    });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.FUND,
      action: LOG_ACTIONS.FUND_OPENING_CANCEL,
      targetId: BigInt(dto.id),
      targetDesc: `期初欠款 ${row.debtNo}`,
      detail: { cancelReason: dto.cancelReason },
      ip,
    });
    return { success: true as const };
  }

  /** 按客户的期初欠款记录（客户抽屉期初子区；含作废——有迹可循） */
  async openingList(query: OpeningDebtListQuery) {
    const rows = await this.prisma.openingDebt.findMany({
      where: { customerId: BigInt(query.customerId) },
      include: { creator: { select: { name: true } }, customer: { select: { name: true } } },
      orderBy: [{ debtDate: 'desc' }, { id: 'desc' }],
    });
    return {
      list: rows.map((r) => ({
        id: Number(r.id),
        debtNo: r.debtNo,
        customerId: Number(r.customerId),
        customerName: r.customer.name,
        status: r.status,
        amount: moneyText(r.amount),
        debtDate: formatDate(r.debtDate),
        remark: r.remark,
        cancelReason: r.cancelReason,
        creatorName: r.creator.name,
        createdAt: formatDateTime(r.createdAt),
        updatedAt: formatDateTime(r.updatedAt),
        canCancel: r.status === OPENING_DEBT_STATUS.COMPLETED,
      })),
    };
  }

  private async openingDetail(id: number) {
    const row = await this.prisma.openingDebt.findUnique({
      where: { id: BigInt(id) },
      include: { creator: { select: { name: true } }, customer: { select: { name: true } } },
    });
    if (!row) throw new BizException(ERR.ORDER.NOT_CANCELLABLE, '期初欠款不存在或已被删除');
    return {
      id: Number(row.id),
      debtNo: row.debtNo,
      customerId: Number(row.customerId),
      customerName: row.customer.name,
      status: row.status,
      amount: moneyText(row.amount),
      debtDate: formatDate(row.debtDate),
      remark: row.remark,
      cancelReason: row.cancelReason,
      creatorName: row.creator.name,
      createdAt: formatDateTime(row.createdAt),
      updatedAt: formatDateTime(row.updatedAt),
      canCancel: row.status === OPENING_DEBT_STATUS.COMPLETED,
    };
  }
}
