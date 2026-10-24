import { Injectable } from '@nestjs/common';
import { ERR, LOG_ACTIONS, LOG_MODULES, OPENING_DEBT_STATUS } from '@butler/api-contracts';
import type {
  OpeningDebtCancelDto,
  OpeningDebtCreateDto,
  OpeningDebtListQuery,
} from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { nextOrderNo } from '../../common/utils/order-no.js';
import { moneyText } from '../../common/utils/money.js';
import { formatDate, formatDateTime, parseDate } from '../../common/utils/date.js';
import { OperationLogService } from '../system/operation-log.service.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';

/**
 * 期初欠款（QC 单号，2026-10-24 从 fund.service 拆出）：系统上线时存量老账建账，
 * 仅管理员 fund.opening。只增不改、作废留痕（余额恒等式正项，作废即回滚）。
 * 停用客户也放行（老账客户多已停用）。
 */
@Injectable()
export class FundOpeningService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
  ) {}

  /** 录期初欠款：存量老账建账（余额恒等式正项）；停用客户也放行（老账客户多已停用） */
  async openingCreate(dto: OpeningDebtCreateDto, operator: JwtUserPayload, ip: string) {
    const customer = await this.prisma.customer.findUnique({
      where: { id: BigInt(dto.customerId) },
      select: { id: true, name: true },
    });
    if (!customer) throw new BizException(ERR.PARTNER.CUSTOMER_NOT_FOUND, '客户不存在或已被删除');

    // 单号：计数器原子取号（2026-10-21 加固）。必须在事务外（计数器行锁持有到 commit）
    const debtNo = await nextOrderNo(this.prisma, 'opening_debts');

    const createdId = await this.prisma.$transaction(async (tx) => {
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
      return created.id;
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
