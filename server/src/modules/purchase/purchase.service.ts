import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma-client/client.js';
import {
  ERR,
  INVENTORY_BIZ_TYPES,
  LOG_ACTIONS,
  LOG_MODULES,
  PURCHASE_ORDER_STATUS,
} from '@butler/api-contracts';
import type {
  PurchaseCancelDto,
  PurchaseCreateDto,
  PurchaseItemSummaryQuery,
  PurchaseListQuery,
  PurchaseUpdateDto,
} from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { FundLedgerService } from '../fund/fund-ledger.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { nextOrderNo, isUniqueConflict } from '../../common/utils/order-no.js';
import { add, dec, neg, moneyText, qtyText, type DecInput } from '../../common/utils/money.js';
import { formatDate, formatDateTime, parseDate } from '../../common/utils/date.js';
import { calcLineAmount } from './purchase-calc.js';
import { assertSupplierExists, lockPurchaseOrder } from './purchase-lock.js';
import { assertNoDuplicateProductIds } from '../../common/utils/order-items.js';
import { assertProductsExist } from '../../common/utils/product-assert.js';
import { OperationLogService } from '../system/operation-log.service.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';

/**
 * 采购模块（REQUIREMENTS 3.2 / 5.1 / 规则 C 组）：
 * - 开单在途：不动库存、不生成应付（C1）；开单时可顺手登记付款（先款后货，走
 *   FundLedgerService 唯一入口记流水，货未到表现为供应商预付负余额）
 * - 编辑：仅 in_transit 可改（部分/已入库的冲正重入编辑）；乐观锁 B3
 * - 取消：仅 in_transit，取消 ≈ 作废，限管理员（铁律 10，权限码 sale.void）
 * - 货到确认在 purchase-inbound.service（入库管道）；行锁/前置校验在 purchase-lock
 * - 金额全部走 money.ts 口径（round2 行金额、half-up、值域护栏）
 */

/** 详情查询的统一 include（findUnique 与 toDto 类型共用，保证推导一致） */
const orderInclude = {
  supplier: { select: { name: true } },
  creator: { select: { name: true } },
  items: {
    include: { product: { include: { unit: { select: { name: true } } } } },
    orderBy: { id: 'asc' as const },
  },
  receipts: {
    include: {
      operator: { select: { name: true } },
      items: { include: { product: { select: { name: true } } }, orderBy: { id: 'asc' as const } },
    },
    orderBy: { id: 'desc' as const },
  },
} satisfies Prisma.PurchaseOrderInclude;

type OrderRow = Prisma.PurchaseOrderGetPayload<{ include: typeof orderInclude }>;

@Injectable()
export class PurchaseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly ledger: FundLedgerService,
    private readonly opLog: OperationLogService,
  ) {}

  // ---------------- 查询 ----------------

  /** 列表/明细汇总共用的筛选项（hideCancelled 仅在未显式筛状态时生效） */
  private listWhere(query: PurchaseListQuery | PurchaseItemSummaryQuery) {
    return {
      ...(query.status ? { status: query.status } : {}),
      ...(query.hideCancelled && !query.status
        ? { status: { not: PURCHASE_ORDER_STATUS.CANCELLED } }
        : {}),
      ...(query.keyword
        ? {
            OR: [
              { orderNo: { contains: query.keyword } },
              { supplier: { name: { contains: query.keyword } } },
            ],
          }
        : {}),
    };
  }

  async list(query: PurchaseListQuery) {
    const where = this.listWhere(query);
    const [rows, total, agg] = await Promise.all([
      this.prisma.purchaseOrder.findMany({
        where,
        include: { supplier: { select: { name: true } }, creator: { select: { name: true } } },
        orderBy: [{ orderDate: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.purchaseOrder.count({ where }),
      // 表尾合计：当前筛选全量（非当前页）
      this.prisma.purchaseOrder.aggregate({ _sum: { totalAmount: true, paidAmount: true }, where }),
    ]);
    const payable = dec(agg._sum.totalAmount ?? '0');
    const paid = dec(agg._sum.paidAmount ?? '0');
    return {
      list: rows.map((r) => ({ ...this.headDto(r), items: undefined })),
      total,
      totals: [
        { label: '应付合计', value: moneyText(payable) },
        { label: '实付合计', value: moneyText(paid) },
        { label: '待付合计', value: moneyText(payable.sub(paid)) },
      ],
    };
  }

  /** 商品明细视图：当前筛选下按商品汇总订购/已收/金额 */
  async itemSummary(query: PurchaseItemSummaryQuery) {
    const grouped = await this.prisma.purchaseOrderItem.groupBy({
      by: ['productId'],
      _sum: { orderedQty: true, receivedQty: true, amount: true },
      where: { purchaseOrder: this.listWhere(query) },
      orderBy: { _sum: { amount: 'desc' } },
    });
    const products = await this.prisma.product.findMany({
      where: { id: { in: grouped.map((g) => g.productId) } },
      select: { id: true, code: true, name: true, spec: true, unit: { select: { name: true } } },
    });
    const byId = new Map(products.map((p) => [p.id, p]));
    const list = grouped
      .map((g) => {
        const p = byId.get(g.productId);
        if (!p) return null;
        return {
          productId: Number(g.productId),
          code: p.code,
          name: p.name,
          spec: p.spec,
          unitName: p.unit.name,
          orderedQty: qtyText(g._sum.orderedQty ?? '0'),
          receivedQty: qtyText(g._sum.receivedQty ?? '0'),
          amount: moneyText(g._sum.amount ?? '0'),
        };
      })
      .filter((r) => r != null);
    return { list };
  }

  async detail(id: number) {
    const row = await this.prisma.purchaseOrder.findUnique({
      where: { id: BigInt(id) },
      include: orderInclude,
    });
    if (!row) throw new BizException(ERR.ORDER.NOT_EDITABLE, '采购单不存在或已被删除');
    return this.toDto(row);
  }

  // ---------------- 开单 / 编辑 / 取消 ----------------

  async create(dto: PurchaseCreateDto, operator: JwtUserPayload, ip: string) {
    await assertSupplierExists(this.prisma, dto.supplierId);
    await assertProductsExist(this.prisma, dto.items.map((i) => i.productId));
    assertNoDuplicateProductIds(dto.items.map((i) => i.productId));
    const { lines, totalAmount } = this.buildLines(dto.items);

    // 单号唯一索引兜底并发重号（B2）：冲突整事务重试 ≤3 次
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const row = await this.prisma.$transaction(async (tx) => {
          const orderNo = await nextOrderNo(tx, 'purchase_orders', 'CG');
          const created = await tx.purchaseOrder.create({
            data: {
              orderNo,
              supplierId: dto.supplierId,
              status: 'in_transit',
              totalAmount,
              orderDate: parseDate(dto.orderDate),
              expectedArrivalDate: dto.expectedArrivalDate ? parseDate(dto.expectedArrivalDate) : null,
              logisticsNo: dto.logisticsNo,
              remark: dto.remark,
              creatorId: BigInt(operator.sub),
              items: { create: lines },
            },
          });
          // 开单登记付款（先款后货，3.2）：记付款流水 + FIFO 重算，同事务原子提交；
          // 货未到时表现为供应商预付负余额，货到入库后自动核销本单
          if (dto.initialPayment != null) {
            await this.ledger.recordSupplierPayment(tx, {
              supplierId: dto.supplierId,
              amount: dto.initialPayment.amount,
              method: dto.initialPayment.paymentMethod,
              bizDate: dto.orderDate,
              remark:
                dto.initialPayment.remark ??
                `采购单 ${created.orderNo} 开单付款`,
              operatorId: Number(operator.sub),
            });
          }
          return created;
        });
        await this.opLog.log({
          userId: BigInt(operator.sub),
          username: operator.username,
          module: LOG_MODULES.PURCHASE,
          action: LOG_ACTIONS.PURCHASE_CREATE,
          targetId: row.id,
          targetDesc: `采购单 ${row.orderNo}`,
          detail: { totalAmount, lines: lines.length },
          ip,
        });
        return this.detail(Number(row.id));
      } catch (e) {
        lastErr = e;
        if (!isUniqueConflict(e)) throw e;
      }
    }
    throw lastErr;
  }

  async update(dto: PurchaseUpdateDto, operator: JwtUserPayload, ip: string) {
    await assertSupplierExists(this.prisma, dto.supplierId);
    await assertProductsExist(this.prisma, dto.items.map((i) => i.productId));
    assertNoDuplicateProductIds(dto.items.map((i) => i.productId));
    const { lines, totalAmount } = this.buildLines(dto.items);

    let reversedCount = 0;
    await this.prisma.$transaction(async (tx) => {
      const locked = await lockPurchaseOrder(tx, dto.id);
      if (locked.status === PURCHASE_ORDER_STATUS.CANCELLED) {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '已取消的采购单不可编辑');
      }
      // 乐观锁（B3）：提交时的 updated_at 与服务端不一致 = 已被他人修改
      const fresh = await tx.purchaseOrder.findUniqueOrThrow({
        where: { id: BigInt(dto.id) },
        select: { updatedAt: true },
      });
      if (formatDateTime(fresh.updatedAt) !== dto.expectedUpdatedAt) {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '单据已被他人修改，请刷新后重试');
      }

      // 冲正重入（B6，方案 A）：部分/全部入库的单编辑时，撤销全部 normal 批次的库存
      // （reverse 流水、批次标 reversed，均价保持撤销时点值——成本向前演进不回溯历史）；
      // 明细行删除重建（receivedQty 清零），单据回到在途，收货流程重新确认。
      if (locked.status !== PURCHASE_ORDER_STATUS.IN_TRANSIT) {
        const receipts = await tx.purchaseReceipt.findMany({
          where: { purchaseOrderId: BigInt(dto.id), status: 'normal' },
          include: { items: true },
        });
        const undoLines = receipts
          .flatMap((rc) =>
            rc.items.map((it) => ({
              receiptId: Number(rc.id),
              productId: Number(it.productId),
              qty: it.qty,
            })),
          )
          .sort((a, b) => a.productId - b.productId);
        for (const l of undoLines) {
          await this.inventory.changeStock(tx, {
            productId: l.productId,
            changeQty: neg(l.qty),
            bizType: INVENTORY_BIZ_TYPES.REVERSE,
            bizId: l.receiptId,
            operatorId: Number(operator.sub),
            remark: `单据修改冲正（${locked.orderNo}）`,
          });
        }
        for (const rc of receipts) {
          await tx.purchaseReceipt.update({ where: { id: rc.id }, data: { status: 'reversed' } });
        }
        reversedCount = receipts.length;
      }

      await tx.purchaseOrderItem.deleteMany({ where: { purchaseOrderId: BigInt(dto.id) } });
      await tx.purchaseOrder.update({
        where: { id: BigInt(dto.id) },
        data: {
          supplierId: dto.supplierId,
          totalAmount,
          status: 'in_transit',
          orderDate: parseDate(dto.orderDate),
          expectedArrivalDate: dto.expectedArrivalDate ? parseDate(dto.expectedArrivalDate) : null,
          logisticsNo: dto.logisticsNo,
          remark: dto.remark,
          items: { create: lines },
        },
      });
    });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PURCHASE,
      action: LOG_ACTIONS.PURCHASE_UPDATE,
      targetId: BigInt(dto.id),
      targetDesc: `采购单 ${dto.id}`,
      detail: { totalAmount, lines: lines.length, reversedReceipts: reversedCount },
      ip,
    });
    return this.detail(dto.id);
  }

  async cancel(dto: PurchaseCancelDto, operator: JwtUserPayload, ip: string) {
    await this.prisma.$transaction(async (tx) => {
      const locked = await lockPurchaseOrder(tx, dto.id);
      if (locked.status !== PURCHASE_ORDER_STATUS.IN_TRANSIT) {
        throw new BizException(ERR.ORDER.NOT_CANCELLABLE, '仅未收货的在途采购单可取消');
      }
      await tx.purchaseOrder.update({
        where: { id: BigInt(dto.id) },
        data: {
          status: 'cancelled',
          cancelReason: dto.cancelReason,
          cancelledBy: BigInt(operator.sub),
          cancelledAt: new Date(),
        },
      });
    });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PURCHASE,
      action: LOG_ACTIONS.PURCHASE_CANCEL,
      targetId: BigInt(dto.id),
      targetDesc: `采购单 ${dto.id}`,
      detail: { cancelReason: dto.cancelReason },
      ip,
    });
    return { success: true as const };
  }

  // ---------------- 私有 ----------------

  /** 明细行折算（money.md：行金额唯一取整点 calcLineAmount）；总额 = Σ行金额 */
  private buildLines(items: PurchaseCreateDto['items']) {
    const lines = items.map((i) => ({
      productId: i.productId,
      orderedQty: qtyText(i.orderedQty),
      unitPrice: moneyText(i.unitPrice),
      amount: calcLineAmount(i.orderedQty, i.unitPrice),
      remark: i.remark,
    }));
    const totalAmount = moneyText(add(...lines.map((l) => l.amount)));
    return { lines, totalAmount };
  }

  /** 单头 DTO（列表与详情共用，操作位服务端算好供前端显隐） */
  private headDto(r: {
    id: bigint;
    orderNo: string;
    supplierId: bigint;
    supplier: { name: string };
    status: string;
    totalAmount: DecInput;
    freight: DecInput;
    paidAmount: DecInput;
    paymentStatus: string;
    orderDate: Date;
    expectedArrivalDate: Date | null;
    logisticsNo: string | null;
    cancelReason: string | null;
    remark: string | null;
    creator: { name: string };
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      id: Number(r.id),
      orderNo: r.orderNo,
      supplierId: Number(r.supplierId),
      supplierName: r.supplier.name,
      status: r.status,
      totalAmount: moneyText(r.totalAmount),
      freight: moneyText(r.freight),
      paidAmount: moneyText(r.paidAmount),
      paymentStatus: r.paymentStatus,
      orderDate: formatDate(r.orderDate),
      expectedArrivalDate: r.expectedArrivalDate ? formatDate(r.expectedArrivalDate) : null,
      logisticsNo: r.logisticsNo,
      cancelReason: r.cancelReason,
      remark: r.remark,
      creatorName: r.creator.name,
      createdAt: formatDateTime(r.createdAt),
      updatedAt: formatDateTime(r.updatedAt),
      canEdit: r.status !== PURCHASE_ORDER_STATUS.CANCELLED,
      canConfirm: r.status === PURCHASE_ORDER_STATUS.IN_TRANSIT || r.status === PURCHASE_ORDER_STATUS.PARTIAL,
      canCancel: r.status === PURCHASE_ORDER_STATUS.IN_TRANSIT,
    };
  }

  private toDto(row: OrderRow) {
    return {
      ...this.headDto(row),
      items: row.items.map((i) => ({
        id: Number(i.id),
        productId: Number(i.productId),
        productName: i.product.name,
        productCode: i.product.code,
        spec: i.product.spec,
        unitName: i.product.unit?.name ?? null,
        orderedQty: qtyText(i.orderedQty),
        unitPrice: moneyText(i.unitPrice),
        amount: moneyText(i.amount),
        receivedQty: qtyText(i.receivedQty),
        remark: i.remark,
      })),
      receipts: row.receipts.map((rc) => ({
        id: Number(rc.id),
        receiptNo: rc.receiptNo,
        totalAmount: moneyText(rc.totalAmount),
        freight: moneyText(rc.freight),
        status: rc.status,
        operatorName: rc.operator.name,
        remark: rc.remark,
        createdAt: formatDateTime(rc.createdAt),
        items: rc.items.map((ri) => ({
          productId: Number(ri.productId),
          productName: ri.product.name,
          qty: qtyText(ri.qty),
          unitPrice: moneyText(ri.unitPrice),
          amount: moneyText(ri.amount),
        })),
      })),
    };
  }
}
