import { Injectable } from '@nestjs/common';
import {
  ERR,
  INVENTORY_BIZ_TYPES,
  LOG_ACTIONS,
  LOG_MODULES,
  PURCHASE_RETURN_STATUS,
} from '@butler/api-contracts';
import type {
  PurchaseReturnCancelDto,
  PurchaseReturnCreateDto,
  PurchaseReturnListQuery,
} from '@butler/api-contracts';
import { Prisma } from '../../generated/prisma-client/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { FundLedgerService } from '../fund/fund-ledger.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { nextOrderNo, isUniqueConflict } from '../../common/utils/order-no.js';
import { add, neg, moneyText, qtyText } from '../../common/utils/money.js';
import { formatDateTime } from '../../common/utils/date.js';
import { calcLineAmount } from './purchase-calc.js';
import { assertSupplierExists } from './purchase-lock.js';
import { assertNoDuplicateProductIds } from '../../common/utils/order-items.js';
import { assertProductsExist } from '../../common/utils/product-assert.js';
import { OperationLogService } from '../system/operation-log.service.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';

/**
 * 采购退货（REQUIREMENTS 3.2 / A7）：
 * - 开单即生效（无草稿）：单事务 = 生成 CT 单号 → 建单+行 → 逐商品（id 序）扣库存
 *   （purchase_return 流水）；库存不足由 changeStock 拦截（不超卖）
 * - 成本按当前均价扣、不重算均价（A7）；应付冲减由流水推导（M5）
 * - 作废（管理员 sale.void）：库存反向回滚（reverse 流水），状态 cancelled
 */

const returnInclude = {
  supplier: { select: { name: true } },
  purchaseOrder: { select: { orderNo: true } },
  creator: { select: { name: true } },
  items: { include: { product: { select: { name: true, code: true } } }, orderBy: { id: 'asc' as const } },
} satisfies Prisma.PurchaseReturnOrderInclude;

type ReturnRow = Prisma.PurchaseReturnOrderGetPayload<{ include: typeof returnInclude }>;

@Injectable()
export class PurchaseReturnService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly ledger: FundLedgerService,
    private readonly opLog: OperationLogService,
  ) {}

  async list(query: PurchaseReturnListQuery) {
    const where = query.keyword
      ? {
          OR: [
            { returnNo: { contains: query.keyword } },
            { supplier: { name: { contains: query.keyword } } },
          ],
        }
      : undefined;
    const [rows, total] = await Promise.all([
      this.prisma.purchaseReturnOrder.findMany({
        where,
        include: returnInclude,
        orderBy: { id: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.purchaseReturnOrder.count({ where }),
    ]);
    return { list: rows.map((r) => this.toDto(r)), total };
  }

  async detail(id: number) {
    const row = await this.prisma.purchaseReturnOrder.findUnique({
      where: { id: BigInt(id) },
      include: returnInclude,
    });
    if (!row) throw new BizException(ERR.ORDER.NOT_EDITABLE, '退货单不存在或已被删除');
    return this.toDto(row);
  }

  async create(dto: PurchaseReturnCreateDto, operator: JwtUserPayload, ip: string) {
    await assertSupplierExists(this.prisma, dto.supplierId);
    if (dto.purchaseOrderId != null) {
      const po = await this.prisma.purchaseOrder.findUnique({
        where: { id: BigInt(dto.purchaseOrderId) },
        select: { id: true },
      });
      if (!po) throw new BizException(ERR.ORDER.NOT_EDITABLE, '关联的采购单不存在');
    }
    assertNoDuplicateProductIds(dto.items.map((i) => i.productId));
    await assertProductsExist(this.prisma, dto.items.map((i) => i.productId));
    const amounts = dto.items.map((i) => calcLineAmount(i.qty, i.unitPrice));
    const totalAmount = moneyText(add(...amounts));
    const lines = dto.items
      .map((i, idx) => ({ productId: i.productId, qty: i.qty, amount: amounts[idx] }))
      .sort((a, b) => a.productId - b.productId); // 商品 id 序扣库存，防死锁

    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const { returnNo, receiptId } = await this.prisma.$transaction(async (tx) => {
          const returnNo = await nextOrderNo(tx, 'purchase_return_orders', 'CT');
          const created = await tx.purchaseReturnOrder.create({
            data: {
              returnNo,
              supplierId: dto.supplierId,
              purchaseOrderId: dto.purchaseOrderId != null ? BigInt(dto.purchaseOrderId) : null,
              status: 'completed',
              totalAmount,
              remark: dto.remark,
              creatorId: BigInt(operator.sub),
              items: {
                create: dto.items.map((i, idx) => ({
                  productId: i.productId,
                  qty: qtyText(i.qty),
                  unitPrice: moneyText(i.unitPrice),
                  amount: amounts[idx],
                })),
              },
            },
            select: { id: true },
          });
          // 逐商品扣库存（A7：按当前均价扣成本，changeStock 流水即成本事件；不足自动拦截）
          for (const l of lines) {
            await this.inventory.changeStock(tx, {
              productId: l.productId,
              changeQty: neg(l.qty),
              bizType: INVENTORY_BIZ_TYPES.PURCHASE_RETURN,
              bizId: Number(created.id),
              operatorId: Number(operator.sub),
              remark: '采购退货',
            });
          }
          // 应付冲减（流水推导）：FIFO 重算该供应商全部单据付款状态（E5）
          await this.ledger.recalcSupplierOrders(tx, dto.supplierId);
          return { returnNo, receiptId: created.id };
        });
        await this.opLog.log({
          userId: BigInt(operator.sub),
          username: operator.username,
          module: LOG_MODULES.PURCHASE,
          action: LOG_ACTIONS.PURCHASE_RETURN_CREATE,
          targetId: receiptId,
          targetDesc: `退货单 ${returnNo}`,
          detail: { totalAmount, lines: dto.items.length, purchaseOrderId: dto.purchaseOrderId },
          ip,
        });
        return { returnNo };
      } catch (e) {
        lastErr = e;
        if (!isUniqueConflict(e)) throw e;
      }
    }
    throw lastErr;
  }

  /** 作废（管理员）：库存反向回滚（reverse 流水），状态 cancelled；不可逆 */
  async cancel(dto: PurchaseReturnCancelDto, operator: JwtUserPayload, ip: string) {
    await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: bigint; status: string }>>`
        SELECT id, status::text AS status FROM purchase_return_orders WHERE id = ${BigInt(dto.id)} FOR UPDATE
      `;
      if (rows.length === 0) throw new BizException(ERR.ORDER.NOT_EDITABLE, '退货单不存在或已被删除');
      if (rows[0].status !== PURCHASE_RETURN_STATUS.COMPLETED) {
        throw new BizException(ERR.ORDER.NOT_CANCELLABLE, '该退货单已作废');
      }
      const items = await tx.purchaseReturnItem.findMany({
        where: { returnOrderId: BigInt(dto.id) },
        orderBy: { productId: 'asc' },
      });
      for (const item of items) {
        await this.inventory.changeStock(tx, {
          productId: Number(item.productId),
          changeQty: item.qty,
          bizType: INVENTORY_BIZ_TYPES.REVERSE,
          bizId: dto.id,
          operatorId: Number(operator.sub),
          remark: '作废采购退货回滚',
        });
      }
      await tx.purchaseReturnOrder.update({
        where: { id: BigInt(dto.id) },
        data: { status: 'cancelled' },
      });
      // 作废回滚应付冲减：FIFO 重算该供应商单据付款状态（E5）
      const row = await tx.purchaseReturnOrder.findUniqueOrThrow({
        where: { id: BigInt(dto.id) },
        select: { supplierId: true },
      });
      await this.ledger.recalcSupplierOrders(tx, Number(row.supplierId));
    });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PURCHASE,
      action: LOG_ACTIONS.PURCHASE_RETURN_CANCEL,
      targetId: BigInt(dto.id),
      targetDesc: `退货单 ${dto.id}`,
      ip,
    });
    return { success: true as const };
  }

  private toDto(row: ReturnRow) {
    return {
      id: Number(row.id),
      returnNo: row.returnNo,
      supplierId: Number(row.supplierId),
      supplierName: row.supplier.name,
      purchaseOrderId: row.purchaseOrderId != null ? Number(row.purchaseOrderId) : null,
      purchaseOrderNo: row.purchaseOrder?.orderNo ?? null,
      status: row.status,
      totalAmount: moneyText(row.totalAmount),
      remark: row.remark,
      creatorName: row.creator.name,
      createdAt: formatDateTime(row.createdAt),
      canCancel: row.status === PURCHASE_RETURN_STATUS.COMPLETED,
      items: row.items.map((i) => ({
        productId: Number(i.productId),
        productName: i.product.name,
        productCode: i.product.code,
        qty: qtyText(i.qty),
        unitPrice: moneyText(i.unitPrice),
        amount: moneyText(i.amount),
      })),
    };
  }
}
