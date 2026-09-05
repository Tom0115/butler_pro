import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma-client/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { nextOrderNo } from '../../common/utils/order-no.js';
import { fromCents, toCents, moneyText, dec, type DecInput } from '../../common/utils/money.js';
import { parseDate } from '../../common/utils/date.js';
import { allocateFifo, derivePaymentStatus } from './fund-fifo.js';

/**
 * 资金记账唯一入口（与库存 B1 同构）：一切收付款流水的写入/删除，以及变更后的
 * 单据付款状态 FIFO 重算，必须经本服务，禁止业务模块散写 payment_records。
 *
 * - recordSettlement：单据现结收款（销售开单/执行出库/冲正重出时由销售服务调用），
 *   关联写结构化列 settle_order_no（部分唯一索引兜底重复现结）；remark 同文本仅作展示
 * - deleteSettlements：按单号删除现结流水（编辑冲正重出/作废时同步），按 settle_order_no 精确匹配
 * - recalcCustomerOrders / recalcSupplierOrders：FIFO 重算该往来方全部单据付款状态（E5）
 *
 * 并发防线：两个 recalc 入口先 SELECT ... FOR UPDATE 锁往来方行，把"读快照 →
 * 内存算 → 逐单写"串行化，杜绝 READ COMMITTED 下并发事务用陈旧快照覆盖
 * paid_amount/payment_status。所有方法要求调用方处于事务内（tx 传入），与单据变更原子提交。
 */

type Tx = Prisma.TransactionClient;

/** 单据现结流水 remark 前缀（仅展示用途；关联识别一律用 settle_order_no 列） */
const SETTLE_MARK = '销售单现结:';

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
      amount: DecInput;
      method: string;
      bizDate: string;
      operatorId: number;
    },
  ): Promise<void> {
    if (dec(args.amount).lte(0)) return;
    await tx.paymentRecord.create({
      data: {
        paymentNo: await nextOrderNo(tx, 'payment_records', 'SK'),
        type: 'receipt',
        customerId: BigInt(args.customerId),
        amount: moneyText(args.amount),
        paymentMethod: args.method as 'cash' | 'wechat' | 'alipay' | 'bank',
        bizDate: parseDate(args.bizDate),
        settleOrderNo: args.orderNo,
        remark: `${SETTLE_MARK}${args.orderNo}`,
        creatorId: BigInt(args.operatorId),
      },
    });
    await this.recalcCustomerOrders(tx, args.customerId);
  }

  /** 删除指定单据的全部现结流水（编辑冲正重出/作废时），随后应调用 recalc */
  async deleteSettlements(tx: Tx, orderNo: string): Promise<void> {
    await tx.paymentRecord.deleteMany({
      where: { settleOrderNo: orderNo },
    });
  }

  /**
   * 登记供应商付款流水（采购开单时登记付款，3.2 先款后货）并重算该供应商单据状态。
   * amount ≤ 0 静默跳过；货未到时该流水表现为供应商负余额（预付，E1 推导），
   * 货到入库生成应付后由 recalcSupplierOrders 按 FIFO 自动核销到本单。
   */
  async recordSupplierPayment(
    tx: Tx,
    args: {
      supplierId: number;
      amount: DecInput;
      method: string;
      bizDate: string;
      remark: string | null;
      operatorId: number;
    },
  ): Promise<void> {
    if (dec(args.amount).lte(0)) return;
    await tx.paymentRecord.create({
      data: {
        paymentNo: await nextOrderNo(tx, 'payment_records', 'FK'),
        type: 'payment',
        supplierId: BigInt(args.supplierId),
        amount: moneyText(args.amount),
        paymentMethod: args.method as 'cash' | 'wechat' | 'alipay' | 'bank',
        bizDate: parseDate(args.bizDate),
        remark: args.remark,
        creatorId: BigInt(args.operatorId),
      },
    });
    await this.recalcSupplierOrders(tx, args.supplierId);
  }

  /**
   * 重算某客户全部已出库销售单的收款状态（FIFO，E5）：
   * 现结流水直冲本单；其余流水按 biz_date+id 升序冲抵，以单据金额为上限。
   * 入口行锁 customers 行，串行化并发重算。
   */
  async recalcCustomerOrders(tx: Tx, customerId: number): Promise<void> {
    await tx.$queryRaw`
      SELECT id FROM customers WHERE id = ${BigInt(customerId)} FOR UPDATE
    `;
    const orders = await tx.salesOrder.findMany({
      where: { customerId: BigInt(customerId), status: 'completed' },
      select: { id: true, orderNo: true, totalAmount: true, saleDate: true },
      orderBy: [{ saleDate: 'asc' }, { id: 'asc' }],
    });
    if (orders.length === 0) return;

    const payments = await tx.paymentRecord.findMany({
      where: { customerId: BigInt(customerId), type: 'receipt' },
      select: { id: true, amount: true, bizDate: true, settleOrderNo: true },
      orderBy: [{ bizDate: 'asc' }, { id: 'asc' }],
    });

    const paidByKey = allocateFifo(
      orders.map((o) => ({ key: o.orderNo, total: o.totalAmount })),
      payments.map((p) => ({ amount: p.amount, directKey: p.settleOrderNo })),
    );

    for (const o of orders) {
      const totalCents = toCents(o.totalAmount);
      const paidCents = Math.min(paidByKey.get(o.orderNo) ?? 0, totalCents);
      await tx.salesOrder.update({
        where: { id: o.id },
        data: {
          paidAmount: moneyText(fromCents(paidCents)),
          paymentStatus: derivePaymentStatus(paidCents, totalCents),
        },
      });
    }
  }

  /**
   * 重算某供应商全部采购单的付款状态（FIFO）：
   * 单据应付 = Σ normal 入库批次金额（含运费，C4）；付款按 biz_date+id 升序冲抵。
   * 入口行锁 suppliers 行，串行化并发重算；批次应付按单据分组一次聚合（无 N+1）。
   */
  async recalcSupplierOrders(tx: Tx, supplierId: number): Promise<void> {
    await tx.$queryRaw`
      SELECT id FROM suppliers WHERE id = ${BigInt(supplierId)} FOR UPDATE
    `;
    const orders = await tx.purchaseOrder.findMany({
      where: { supplierId: BigInt(supplierId), status: { in: ['partial', 'completed'] } },
      select: { id: true, orderNo: true, orderDate: true },
      orderBy: [{ orderDate: 'asc' }, { id: 'asc' }],
    });
    if (orders.length === 0) return;

    const aggregates = await tx.purchaseReceipt.groupBy({
      by: ['purchaseOrderId'],
      where: { purchaseOrderId: { in: orders.map((o) => o.id) }, status: 'normal' },
      _sum: { totalAmount: true },
    });
    const payableByKey = new Map<string, number>();
    const sumByOrderId = new Map(aggregates.map((a) => [a.purchaseOrderId, a._sum.totalAmount]));
    for (const o of orders) {
      payableByKey.set(o.orderNo, toCents(sumByOrderId.get(o.id) ?? '0'));
    }

    const payments = await tx.paymentRecord.findMany({
      where: { supplierId: BigInt(supplierId), type: 'payment' },
      select: { id: true, amount: true, bizDate: true },
      orderBy: [{ bizDate: 'asc' }, { id: 'asc' }],
    });
    const paidByKey = allocateFifo(
      orders.map((o) => ({ key: o.orderNo, total: fromCents(payableByKey.get(o.orderNo) ?? 0) })),
      payments.map((p) => ({ amount: p.amount })),
    );

    for (const o of orders) {
      const payableCents = payableByKey.get(o.orderNo) ?? 0;
      const paidCents = Math.min(paidByKey.get(o.orderNo) ?? 0, payableCents);
      await tx.purchaseOrder.update({
        where: { id: o.id },
        data: {
          paidAmount: moneyText(fromCents(paidCents)),
          paymentStatus: derivePaymentStatus(paidCents, payableCents),
        },
      });
    }
  }
}
