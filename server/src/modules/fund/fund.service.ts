import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma-client/client.js';
import { ERR, LOG_ACTIONS, LOG_MODULES, PAYMENT_STATUS } from '@butler/api-contracts';
import type {
  PaymentCancelDto,
  PaymentCreateDto,
  PaymentListQuery,
  PaymentUpdateDto,
} from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { guardDb } from '../../common/prisma/guard-db.js';
import { nextOrderNo } from '../../common/utils/order-no.js';
import { moneyText, neg } from '../../common/utils/money.js';
import { formatDate, formatDateTime, parseDate } from '../../common/utils/date.js';
import { dateColumnWindow } from '../../common/utils/date-window.js';
import { OperationLogService } from '../system/operation-log.service.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';

/**
 * 资金往来——收款单（2026-10-13 最小回归；2026-10-15 页面化 + 上生产补齐）：
 * 现实：钱由老板在系统外收，赊账客户按"给一部分"的方式还款，单据级核销不存在。
 * 收款单只记"某客户某日给了多少钱、让利多少"（客户级事实），与销售单解耦——不核销；
 * 客户余额全流水推导零存储（口径见 FundLedgerService）。未作废随时可编辑（铁律 10；
 * 改即生效无需冲正——余额全流水推导自动纠偏）；作废留痕不删。乐观锁 B3。
 * 收款单 writeOffAmount = 优惠/减免（抹零/让利清账，非负；退款单不带）。
 * 客户往来账/对账单在 FundLedgerService；期初欠款在 FundOpeningService。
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

    // 单号：计数器原子取号（2026-10-21 加固）。必须在事务外——计数器行锁会持有到
    // 事务提交，放进事务内会让同一天的开单串行化。代价：业务回滚时该号作废（允许跳号）。
    const paymentNo = await nextOrderNo(this.prisma, 'payments');

    const createdId = await this.prisma.$transaction(async (tx) => {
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
      return created.id;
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
    const dateRange = dateColumnWindow(query.dateFrom, query.dateTo);
    const keyword = query.keyword?.trim();
    const where = {
      ...(query.customerId != null ? { customerId: BigInt(query.customerId) } : {}),
      ...(query.hideCancelled ? { status: { not: PAYMENT_STATUS.CANCELLED } } : {}),
      ...(dateRange ? { paymentDate: dateRange } : {}),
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
}
