import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma-client/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { nextOrderNo } from '../../common/utils/order-no.js';
import { allocateFifo, derivePaymentStatus } from './fund-fifo.js';

/**
 * 资金记账唯一入口（与库存 B1 同构）：一切收付款流水的写入/删除，以及变更后的
 * 单据付款状态 FIFO 重算，必须经本服务，禁止业务模块散写 payment_records。
 *
 * - recordSettlement：单据现结收款（销售开单/执行出库/冲正重出时由销售服务调用）
 * - deleteSettlements：按单号删除现结流水（编辑冲正重出/作废时同步）
 * - recalcCustomerOrders / recalcSupplierOrders：FIFO 重算该往来方全部单据付款状态（E5）
 *
 * 所有方法要求调用方处于事务内（tx 传入），与单据变更原子提交。
 */

type Tx = Prisma.TransactionClient;

const Q = (n: number) => n.toFixed(2);

/** 单据现结流水 remark 前缀（按 orderNo 直冲本单的识别标记） */
export const SETTLE_MARK = '销售单现结:';

@Injectable()
export class FundLedgerService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 登记单据现结收款流水并重算该客户单据状态。
   * amount ≤ 0 静默跳过（无现结）；散客（customerId 空）不产生应收，由调用方判断。
   */
  async recordSettlement(
    tx: Tx,
    args: {
      orderNo: string;
      customerId: number;
      amount: number;
      method: string;
      bizDate: string;
      operatorId: number;
    },
  ): Promise<void> {
    if (args.amount <= 0) return;
    await tx.paymentRecord.create({
      data: {
        paymentNo: await nextOrderNo(tx, 'payment_records', 'SK'),
        type: 'receipt',
        customerId: BigInt(args.customerId),
        amount: Q(args.amount),
        paymentMethod: args.method as 'cash' | 'wechat' | 'alipay' | 'bank',
        bizDate: new Date(args.bizDate),
        remark: `${SETTLE_MARK}${args.orderNo}`,
        creatorId: BigInt(args.operatorId),
      },
    });
    await this.recalcCustomerOrders(tx, args.customerId);
  }

  /** 删除指定单据的全部现结流水（编辑冲正重出/作废时），随后应调用 recalc */
  async deleteSettlements(tx: Tx, orderNo: string): Promise<void> {
    await tx.paymentRecord.deleteMany({
      where: { remark: { startsWith: `${SETTLE_MARK}${orderNo}` } },
    });
  }

  /**
   * 重算某客户全部已出库销售单的收款状态（FIFO，E5）：
   * 现结流水直冲本单；其余流水按 biz_date+id 升序冲抵，以单据金额为上限。
   */
  async recalcCustomerOrders(tx: Tx, customerId: number): Promise<void> {
    const orders = await tx.salesOrder.findMany({
      where: { customerId: BigInt(customerId), status: 'completed' },
      select: { id: true, orderNo: true, totalAmount: true, saleDate: true },
      orderBy: [{ saleDate: 'asc' }, { id: 'asc' }],
    });
    if (orders.length === 0) return;

    const payments = await tx.paymentRecord.findMany({
      where: { customerId: BigInt(customerId), type: 'receipt' },
      select: { id: true, amount: true, bizDate: true, remark: true },
      orderBy: [{ bizDate: 'asc' }, { id: 'asc' }],
    });

    const paidByKey = allocateFifo(
      orders.map((o) => ({ key: o.orderNo, total: Number(o.totalAmount) })),
      payments.map((p) => ({ amount: Number(p.amount), directKey: this.directKeyOf(p.remark) })),
    );

    for (const o of orders) {
      const paid = Math.min(paidByKey.get(o.orderNo) ?? 0, Number(o.totalAmount));
      await tx.salesOrder.update({
        where: { id: o.id },
        data: {
          paidAmount: Q(paid),
          paymentStatus: derivePaymentStatus(paid, Number(o.totalAmount)),
        },
      });
    }
  }

  /**
   * 重算某供应商全部采购单的付款状态（FIFO）：
   * 单据应付 = Σ normal 入库批次金额（含运费，C4）；付款按 biz_date+id 升序冲抵。
   */
  async recalcSupplierOrders(tx: Tx, supplierId: number): Promise<void> {
    const orders = await tx.purchaseOrder.findMany({
      where: { supplierId: BigInt(supplierId), status: { in: ['partial', 'completed'] } },
      select: { id: true, orderNo: true, orderDate: true },
      orderBy: [{ orderDate: 'asc' }, { id: 'asc' }],
    });
    if (orders.length === 0) return;

    const payableByKey = new Map<string, number>();
    for (const o of orders) {
      const agg = await tx.purchaseReceipt.aggregate({
        where: { purchaseOrderId: o.id, status: 'normal' },
        _sum: { totalAmount: true },
      });
      payableByKey.set(o.orderNo, Number(agg._sum.totalAmount ?? 0));
    }

    const payments = await tx.paymentRecord.findMany({
      where: { supplierId: BigInt(supplierId), type: 'payment' },
      select: { id: true, amount: true, bizDate: true },
      orderBy: [{ bizDate: 'asc' }, { id: 'asc' }],
    });
    const paidByKey = allocateFifo(
      orders.map((o) => ({ key: o.orderNo, total: payableByKey.get(o.orderNo) ?? 0 })),
      payments.map((p) => ({ amount: Number(p.amount) })),
    );

    for (const o of orders) {
      const payable = payableByKey.get(o.orderNo) ?? 0;
      const paid = Math.min(paidByKey.get(o.orderNo) ?? 0, payable);
      await tx.purchaseOrder.update({
        where: { id: o.id },
        data: {
          paidAmount: Q(paid),
          paymentStatus: derivePaymentStatus(paid, payable),
        },
      });
    }
  }

  private directKeyOf(remark: string | null): string | null {
    return remark != null && remark.startsWith(SETTLE_MARK) ? remark.slice(SETTLE_MARK.length) : null;
  }
}
