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
import { applyStatementBudget } from '../../common/db/statement-budget.js';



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



  async paymentCreate(dto: PaymentCreateDto, operator: JwtUserPayload, ip: string) {

    const customer = await this.prisma.customer.findUnique({
      where: { id: BigInt(dto.customerId) },
      select: { id: true, name: true },
    });
    if (!customer) throw new BizException(ERR.CUSTOMER.NOT_FOUND, '客户不存在或已被删除');


    const paymentNo = await nextOrderNo(this.prisma, 'payments');

    const createdId = await this.prisma.$transaction(async (tx) => {
      await applyStatementBudget(tx);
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


  async paymentCancel(dto: PaymentCancelDto, operator: JwtUserPayload, ip: string) {
    const row = await this.prisma.payment.findUnique({
      where: { id: BigInt(dto.id) },
      select: { status: true, version: true, paymentNo: true },
    });
    if (!row) throw new BizException(ERR.ORDER.NOT_CANCELLABLE, '收款单不存在或已被删除');
    if (row.status !== PAYMENT_STATUS.COMPLETED) {
      throw new BizException(ERR.ORDER.NOT_CANCELLABLE, '该收款单已作废');
    }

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


  async paymentUpdate(dto: PaymentUpdateDto, operator: JwtUserPayload, ip: string) {
    const customer = await this.prisma.customer.findUnique({
      where: { id: BigInt(dto.customerId) },
      select: { id: true, name: true },
    });
    if (!customer) throw new BizException(ERR.CUSTOMER.NOT_FOUND, '客户不存在或已被删除');

    const updated = await this.prisma.$transaction(async (tx) => {
      await applyStatementBudget(tx);
      const row = await tx.payment.findUnique({
        where: { id: BigInt(dto.id) },
        select: { status: true, version: true, paymentNo: true },
      });
      if (!row) throw new BizException(ERR.ORDER.NOT_EDITABLE, '收款单不存在或已被删除');
      if (row.status !== PAYMENT_STATUS.COMPLETED) {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '仅未作废的收款单可编辑');
      }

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


  async paymentDetail(id: number) {
    const row = await this.prisma.payment.findUnique({
      where: { id: BigInt(id) },
      include: paymentInclude,
    });
    if (!row) throw new BizException(ERR.ORDER.NOT_EDITABLE, '收款单不存在或已被删除');
    return this.toDto(row);
  }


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

      this.prisma.payment.aggregate({ where: { ...where, amount: { gte: 0 } }, _sum: { writeOffAmount: true } }),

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

      version: row.version,
      canEdit: row.status === PAYMENT_STATUS.COMPLETED,
      canCancel: row.status === PAYMENT_STATUS.COMPLETED,
    };
  }
}
