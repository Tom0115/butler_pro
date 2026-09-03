import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma-client/client.js';
import {
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
  SALES_ORDER_STATUS,
} from '@butler/api-contracts';
import type {
  PaymentCreateDto,
  PaymentDeleteDto,
  PaymentListQuery,
  PaymentUpdateDto,
} from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { guardDb } from '../../common/prisma/guard-db.js';
import { nextOrderNo, isUniqueConflict } from '../../common/utils/order-no.js';
import { formatDate, formatDateTime } from '../../common/utils/date.js';
import { OperationLogService } from '../system/operation-log.service.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';

/**
 * 资金模块（REQUIREMENTS 3.5 / E1/E4/E5）：
 * - 收付款流水可增可改可删（删除仅管理员），任何变更后同一事务重算该往来方全部单据付款状态
 * - FIFO 核销（E5）：单据按业务日期+id 升序排队，流水按 biz_date+id 升序冲抵；
 *   单据现结流水（remark `销售单现结:<orderNo>`）优先直冲本单，不入通用队列
 * - 余额零存储（E1）：应收 = 期初 + Σ销售(含换出) − Σ退回 − Σ收款；应付同构
 */

type Tx = Prisma.TransactionClient;

const Q = (n: number) => n.toFixed(2);

/** 单据现结流水 remark 前缀（销售服务写入，按 orderNo 直冲本单） */
export const SETTLE_MARK = '销售单现结:';

/** FIFO 计算纯数据形态 */
interface FifoPayment {
  id: bigint;
  amount: number;
  orderNoRef: string | null; // 现结流水绑定的单号（remark 解析）
  bizDate: Date;
}

function deriveStatus(paid: number, total: number): 'unpaid' | 'partial' | 'paid' {
  return paid >= total - 1e-9 ? 'paid' : paid > 1e-9 ? 'partial' : 'unpaid';
}

@Injectable()
export class FundService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
  ) {}

  // ---------------- 收付款流水 CRUD ----------------

  async paymentList(query: PaymentListQuery) {
    const where = {
      ...(query.type ? { type: query.type } : {}),
      ...(query.keyword
        ? {
            OR: [
              { paymentNo: { contains: query.keyword } },
              { customer: { name: { contains: query.keyword } } },
              { supplier: { name: { contains: query.keyword } } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.paymentRecord.findMany({
        where,
        include: {
          customer: { select: { name: true } },
          supplier: { select: { name: true } },
          creator: { select: { name: true } },
        },
        orderBy: [{ bizDate: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.paymentRecord.count({ where }),
    ]);
    return {
      list: rows.map((r) => ({
        id: Number(r.id),
        paymentNo: r.paymentNo,
        type: r.type,
        customerId: r.customerId != null ? Number(r.customerId) : null,
        customerName: r.customer?.name ?? null,
        supplierId: r.supplierId != null ? Number(r.supplierId) : null,
        supplierName: r.supplier?.name ?? null,
        amount: Number(r.amount),
        paymentMethod: r.paymentMethod,
        bizDate: formatDate(r.bizDate),
        remark: r.remark,
        creatorName: r.creator.name,
        createdAt: formatDateTime(r.createdAt),
        updatedAt: formatDateTime(r.updatedAt),
      })),
      total,
    };
  }

  async paymentCreate(dto: PaymentCreateDto, operator: JwtUserPayload, ip: string) {
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const { paymentNo } = await this.prisma.$transaction(async (tx) => {
          const prefix = dto.type === 'receipt' ? 'SK' : 'FK';
          const paymentNo = await nextOrderNo(tx, 'payment_records', prefix);
          const row = await guardDb(
            () =>
              tx.paymentRecord.create({
                data: {
                  paymentNo,
                  type: dto.type,
                  customerId: dto.type === 'receipt' && dto.customerId != null ? BigInt(dto.customerId) : null,
                  supplierId: dto.type === 'payment' && dto.supplierId != null ? BigInt(dto.supplierId) : null,
                  amount: Q(dto.amount),
                  paymentMethod: dto.paymentMethod,
                  bizDate: new Date(dto.bizDate),
                  remark: dto.remark,
                  creatorId: BigInt(operator.sub),
                },
              }),
            { unique: { code: ERR.SYSTEM.DATA_CONFLICT, message: '单号生成冲突，请重试' } },
          );
          // 重算该往来方全部单据付款状态（E5，同事务）
          if (dto.type === 'receipt' && dto.customerId != null) {
            await this.recalcCustomerOrders(tx, dto.customerId);
          }
          if (dto.type === 'payment' && dto.supplierId != null) {
            await this.recalcSupplierOrders(tx, dto.supplierId);
          }
          return { paymentNo, rowId: row.id };
        });
        await this.opLog.log({
          userId: BigInt(operator.sub),
          username: operator.username,
          module: LOG_MODULES.FUND,
          action: LOG_ACTIONS.PAYMENT_CREATE,
          targetDesc: `${dto.type === 'receipt' ? '收款' : '付款'}单 ${paymentNo}`,
          detail: { amount: dto.amount, method: dto.paymentMethod, bizDate: dto.bizDate },
          ip,
        });
        return { paymentNo };
      } catch (e) {
        lastErr = e;
        if (!isUniqueConflict(e)) throw e;
      }
    }
    throw lastErr;
  }

  async paymentUpdate(dto: PaymentUpdateDto, operator: JwtUserPayload, ip: string) {
    await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: bigint; type: string; customer_id: bigint | null; supplier_id: bigint | null; updated_at: Date }>>`
        SELECT id, type::text AS type, customer_id, supplier_id, updated_at
        FROM payment_records WHERE id = ${BigInt(dto.id)} FOR UPDATE
      `;
      if (rows.length === 0) throw new BizException(ERR.ORDER.NOT_EDITABLE, '收付款记录不存在');
      const old = rows[0];
      if (formatDateTime(old.updated_at) !== dto.expectedUpdatedAt) {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '记录已被他人修改，请刷新后重试');
      }
      const customerId = dto.type === 'receipt' && dto.customerId != null ? BigInt(dto.customerId) : null;
      const supplierId = dto.type === 'payment' && dto.supplierId != null ? BigInt(dto.supplierId) : null;
      await tx.paymentRecord.update({
        where: { id: BigInt(dto.id) },
        data: {
          customerId,
          supplierId,
          amount: Q(dto.amount),
          paymentMethod: dto.paymentMethod,
          bizDate: new Date(dto.bizDate),
          remark: dto.remark,
        },
      });
      // 新旧往来方都要重算（可能换了对象）
      if (old.customer_id != null) await this.recalcCustomerOrders(tx, Number(old.customer_id));
      if (old.supplier_id != null) await this.recalcSupplierOrders(tx, Number(old.supplier_id));
      if (customerId != null) await this.recalcCustomerOrders(tx, Number(customerId));
      if (supplierId != null) await this.recalcSupplierOrders(tx, Number(supplierId));
    });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.FUND,
      action: LOG_ACTIONS.PAYMENT_UPDATE,
      targetId: BigInt(dto.id),
      targetDesc: `收付款记录 ${dto.id}`,
      detail: { amount: dto.amount, method: dto.paymentMethod, bizDate: dto.bizDate },
      ip,
    });
    return { success: true as const };
  }

  /** 删除仅管理员（E4）；删除后重算该往来方单据状态 */
  async paymentDelete(dto: PaymentDeleteDto, operator: JwtUserPayload, ip: string) {
    await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ type: string; customer_id: bigint | null; supplier_id: bigint | null }>>`
        SELECT type::text AS type, customer_id, supplier_id FROM payment_records WHERE id = ${BigInt(dto.id)} FOR UPDATE
      `;
      if (rows.length === 0) throw new BizException(ERR.ORDER.NOT_EDITABLE, '收付款记录不存在或已被删除');
      await tx.paymentRecord.delete({ where: { id: BigInt(dto.id) } });
      const old = rows[0];
      if (old.customer_id != null) await this.recalcCustomerOrders(tx, Number(old.customer_id));
      if (old.supplier_id != null) await this.recalcSupplierOrders(tx, Number(old.supplier_id));
    });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.FUND,
      action: LOG_ACTIONS.PAYMENT_DELETE,
      targetId: BigInt(dto.id),
      targetDesc: `收付款记录 ${dto.id}`,
      ip,
    });
    return { success: true as const };
  }

  // ---------------- 应收 / 应付（余额实时推导，E1） ----------------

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
    const opening = Number(c.openingBalance);
    const sales = Number(salesAgg._sum.totalAmount ?? 0);
    const returned = Number(retAgg._sum.returnAmount ?? 0);
    const exchanged = Number(exAgg._sum.exchangeAmount ?? 0);
    const received = Number(payAgg._sum.amount ?? 0);
    const accrued = sales + exchanged;
    return {
      openingBalance: opening,
      accruedTotal: accrued,
      returnTotal: returned,
      paidTotal: received,
      balance: round2(opening + accrued - returned - received),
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
    const opening = Number(s.openingBalance);
    const accrued = Number(rcptAgg._sum.totalAmount ?? 0);
    const returned = Number(retAgg._sum.totalAmount ?? 0);
    const paid = Number(payAgg._sum.amount ?? 0);
    return {
      openingBalance: opening,
      accruedTotal: accrued,
      returnTotal: returned,
      paidTotal: paid,
      balance: round2(opening + accrued - returned - paid),
    };
  }

  /** 客户往来下钻：期初 → 逐笔（销售/退回/换出/收款）→ 滚动余额 */
  async receivableFlow(customerId: number) {
    const c = await this.prisma.customer.findUniqueOrThrow({ where: { id: BigInt(customerId) } });
    const opening = Number(c.openingBalance);
    type Entry = { date: Date; seq: number; kind: string; refNo: string | null; inc: number; dec: number };
    const entries: Entry[] = [];
    const sales = await this.prisma.salesOrder.findMany({
      where: { customerId: BigInt(customerId), status: 'completed' },
      select: { orderNo: true, totalAmount: true, saleDate: true, id: true },
    });
    for (const o of sales) {
      entries.push({ date: o.saleDate, seq: Number(o.id) * 10, kind: '销售出库', refNo: o.orderNo, inc: Number(o.totalAmount), dec: 0 });
    }
    const returns = await this.prisma.saleReturnOrder.findMany({
      where: { customerId: BigInt(customerId), status: 'completed' },
      select: { returnNo: true, returnAmount: true, exchangeAmount: true, createdAt: true, id: true },
    });
    for (const r of returns) {
      entries.push({ date: r.createdAt, seq: Number(r.id) * 10 + 1, kind: '销售退回', refNo: r.returnNo, inc: 0, dec: Number(r.returnAmount) });
      if (Number(r.exchangeAmount) > 0) {
        entries.push({ date: r.createdAt, seq: Number(r.id) * 10 + 2, kind: '换出', refNo: r.returnNo, inc: Number(r.exchangeAmount), dec: 0 });
      }
    }
    const payments = await this.prisma.paymentRecord.findMany({
      where: { customerId: BigInt(customerId), type: 'receipt' },
      select: { paymentNo: true, amount: true, bizDate: true, id: true },
    });
    for (const p of payments) {
      entries.push({ date: p.bizDate, seq: Number(p.id) * 10 + 3, kind: '收款', refNo: p.paymentNo, inc: 0, dec: Number(p.amount) });
    }
    entries.sort((a, b) => a.date.getTime() - b.date.getTime() || a.seq - b.seq);
    let balance = opening;
    const flows = entries.map((e) => {
      balance = round2(balance + e.inc - e.dec);
      return { date: formatDateTime(e.date), kind: e.kind, refNo: e.refNo, increase: e.inc, decrease: e.dec, balance };
    });
    return { openingBalance: opening, flows, closingBalance: round2(balance) };
  }

  /** 供应商往来下钻：期初 → 入库批次/采购退货/付款 → 滚动余额 */
  async payableFlow(supplierId: number) {
    const s = await this.prisma.supplier.findUniqueOrThrow({ where: { id: BigInt(supplierId) } });
    const opening = Number(s.openingBalance);
    type Entry = { date: Date; seq: number; kind: string; refNo: string | null; inc: number; dec: number };
    const entries: Entry[] = [];
    const receipts = await this.prisma.purchaseReceipt.findMany({
      where: { supplierId: BigInt(supplierId), status: 'normal' },
      select: { receiptNo: true, totalAmount: true, createdAt: true, id: true },
    });
    for (const r of receipts) {
      entries.push({ date: r.createdAt, seq: Number(r.id) * 10, kind: '采购入库', refNo: r.receiptNo, inc: Number(r.totalAmount), dec: 0 });
    }
    const returns = await this.prisma.purchaseReturnOrder.findMany({
      where: { supplierId: BigInt(supplierId), status: 'completed' },
      select: { returnNo: true, totalAmount: true, createdAt: true, id: true },
    });
    for (const r of returns) {
      entries.push({ date: r.createdAt, seq: Number(r.id) * 10 + 1, kind: '采购退货', refNo: r.returnNo, inc: 0, dec: Number(r.totalAmount) });
    }
    const payments = await this.prisma.paymentRecord.findMany({
      where: { supplierId: BigInt(supplierId), type: 'payment' },
      select: { paymentNo: true, amount: true, bizDate: true, id: true },
    });
    for (const p of payments) {
      entries.push({ date: p.bizDate, seq: Number(p.id) * 10 + 3, kind: '付款', refNo: p.paymentNo, inc: 0, dec: Number(p.amount) });
    }
    entries.sort((a, b) => a.date.getTime() - b.date.getTime() || a.seq - b.seq);
    let balance = opening;
    const flows = entries.map((e) => {
      balance = round2(balance + e.inc - e.dec);
      return { date: formatDateTime(e.date), kind: e.kind, refNo: e.refNo, increase: e.inc, decrease: e.dec, balance };
    });
    return { openingBalance: opening, flows, closingBalance: round2(balance) };
  }

  // ---------------- FIFO 重算（E5，调用方在事务内） ----------------

  /**
   * 重算某客户全部已出库销售单的收款状态（FIFO）：
   * 现结流水（remark `销售单现结:<orderNo>`）直冲本单；其余流水按 biz_date+id 升序冲抵。
   */
  async recalcCustomerOrders(tx: Tx, customerId: number): Promise<void> {
    const orders = await tx.salesOrder.findMany({
      where: { customerId: BigInt(customerId), status: SALES_ORDER_STATUS.COMPLETED },
      select: { id: true, orderNo: true, totalAmount: true, saleDate: true },
      orderBy: [{ saleDate: 'asc' }, { id: 'asc' }],
    });
    if (orders.length === 0) return;

    const payments = await tx.paymentRecord.findMany({
      where: { customerId: BigInt(customerId), type: 'receipt' },
      select: { id: true, amount: true, bizDate: true, remark: true },
      orderBy: [{ bizDate: 'asc' }, { id: 'asc' }],
    });
    const fifo: FifoPayment[] = payments.map((p) => ({
      id: p.id,
      amount: Number(p.amount),
      orderNoRef: p.remark?.startsWith(SETTLE_MARK) ? p.remark.slice(SETTLE_MARK.length) : null,
      bizDate: p.bizDate,
    }));

    // 现结直冲
    const directByOrder = new Map<string, number>();
    const general: FifoPayment[] = [];
    for (const p of fifo) {
      if (p.orderNoRef) {
        directByOrder.set(p.orderNoRef, (directByOrder.get(p.orderNoRef) ?? 0) + p.amount);
      } else {
        general.push(p);
      }
    }

    // FIFO 分摊
    let poolIdx = 0;
    let poolRemain = general.length > 0 ? general[0].amount : 0;
    for (const o of orders) {
      const total = Number(o.totalAmount);
      let paid = directByOrder.get(o.orderNo) ?? 0;
      while (paid < total - 1e-9 && poolIdx < general.length) {
        const use = Math.min(poolRemain, total - paid);
        paid += use;
        poolRemain -= use;
        if (poolRemain <= 1e-9) {
          poolIdx += 1;
          if (poolIdx < general.length) poolRemain = general[poolIdx].amount;
        }
      }
      // 超付（预付）不回吐：FIFO 冲抵以单据金额为上限，多付留在余额（E1 负余额）
      const status = deriveStatus(paid, total);
      await tx.salesOrder.update({
        where: { id: o.id },
        data: { paidAmount: Q(Math.min(paid, total)), paymentStatus: status },
      });
    }
  }

  /** 重算某供应商全部采购单的付款状态（采购单应付 = Σ normal 批次金额，C4） */
  async recalcSupplierOrders(tx: Tx, supplierId: number): Promise<void> {
    const orders = await tx.purchaseOrder.findMany({
      where: { supplierId: BigInt(supplierId), status: { in: ['partial', 'completed'] } },
      select: { id: true, orderNo: true, orderDate: true },
      orderBy: [{ orderDate: 'asc' }, { id: 'asc' }],
    });
    if (orders.length === 0) return;
    const payments = await tx.paymentRecord.findMany({
      where: { supplierId: BigInt(supplierId), type: 'payment' },
      select: { id: true, amount: true, bizDate: true },
      orderBy: [{ bizDate: 'asc' }, { id: 'asc' }],
    });
    let poolIdx = 0;
    let poolRemain = payments.length > 0 ? Number(payments[0].amount) : 0;
    for (const o of orders) {
      const agg = await tx.purchaseReceipt.aggregate({
        where: { purchaseOrderId: o.id, status: 'normal' },
        _sum: { totalAmount: true },
      });
      const payable = Number(agg._sum.totalAmount ?? 0);
      let paid = 0;
      while (paid < payable - 1e-9 && poolIdx < payments.length) {
        const use = Math.min(poolRemain, payable - paid);
        paid += use;
        poolRemain -= use;
        if (poolRemain <= 1e-9) {
          poolIdx += 1;
          if (poolIdx < payments.length) poolRemain = Number(payments[poolIdx].amount);
        }
      }
      const status = deriveStatus(paid, payable);
      await tx.purchaseOrder.update({
        where: { id: o.id },
        data: { paidAmount: Q(Math.min(paid, payable)), paymentStatus: status },
      });
    }
  }
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}
