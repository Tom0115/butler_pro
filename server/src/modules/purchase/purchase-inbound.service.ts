import { Injectable } from '@nestjs/common';
import type Decimal from 'decimal.js';
import { Prisma } from '../../generated/prisma-client/client.js';
import {
  ERR,
  INVENTORY_BIZ_TYPES,
  LOG_ACTIONS,
  LOG_MODULES,
} from '@butler/api-contracts';
import type {
  ConfirmReceiptDto,
  DirectInboundDto,
} from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { nextOrderNo } from '../../common/utils/order-no.js';
import { add, dec, round2, type DecInput } from '../../common/utils/money.js';
import { allocateFreight, calcLineAmount, weightedAvgCost } from './purchase-calc.js';
import { OperationLogService } from '../system/operation-log.service.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';

/**
 * 采购入库用例（REQUIREMENTS C3~C6）：
 * 货到确认（按单/分批）与免单直入共用同一条入库管道：
 * 锁单 → 生成入库批次 → 逐商品（id 序防死锁）锁行 → 加库存+流水（B1）→
 * 均价重算（A3+A6，purchase-calc）→ 最近进价/最近入库/默认供应商联动（C6）。
 * 从 purchase.service 拆出的独立用例服务。
 * 金额/数量（9.10 string 模式）：契约入参即 canonical 文本，全程 DecInput 运算，
 * 落库/响应均为 canonical 文本，禁止 Number() 往返。
 */

type Tx = Prisma.TransactionClient;

const Q = (n: DecInput) => round2(n).toFixed(2);

@Injectable()
export class PurchaseInboundService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
  ) {}


  async confirmReceipt(dto: ConfirmReceiptDto, operator: JwtUserPayload, ip: string) {
    // 行金额与运费分摊在事务外预计算（纯函数，不依赖锁内数据）
    const amounts = dto.items.map((i) => calcLineAmount(i.receivedQty, i.unitPrice));
    const subtotal = add(...amounts);
    const freight = dto.freight ?? '0';
    if (subtotal.isZero() && dec(freight).gt(0)) {
      throw new BizException(ERR.MONEY.INVALID, '全部明细为 0 元赠品时运费无法按金额摊销，请调整实收单价或运费记 0');
    }
    const freightShares = dec(freight).gt(0) ? allocateFreight(freight, amounts) : amounts.map(() => dec(0));
    const receiptTotal = add(subtotal, freight).toFixed(2);

    let receiptNo = '';
    await this.prisma.$transaction(async (tx) => {
      const locked = await this.lockPurchaseOrder(tx, dto.purchaseOrderId);
      if (locked.status !== 'in_transit' && locked.status !== 'partial') {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '该采购单当前状态不可入库确认');
      }
      const poItems = await tx.purchaseOrderItem.findMany({
        where: { purchaseOrderId: BigInt(dto.purchaseOrderId) },
      });
      const itemById = new Map(poItems.map((i) => [Number(i.id), i]));

      // 校验提交行归属并累计实收（允许超收赠品，C3）
      type ConfirmLine = {
        poItem: (typeof poItems)[number];
        productId: number;
        qty: string;
        unitPrice: string;
        amount: string;
        freightShare: Decimal;
      };
      const lines: ConfirmLine[] = dto.items.map((i, idx) => {
        const poItem = itemById.get(i.itemId);
        if (!poItem) throw new BizException(ERR.VALIDATION.FAILED, `入库明细行 ${i.itemId} 不属于该采购单`);
        return {
          poItem,
          productId: Number(poItem.productId),
          qty: i.receivedQty,
          unitPrice: i.unitPrice,
          amount: amounts[idx],
          freightShare: freightShares[idx],
        };
      });
      lines.sort((a, b) => a.productId - b.productId); // 商品 id 序加锁，防并发死锁

      // 生成入库批次
      receiptNo = await nextOrderNo(tx, 'purchase_receipts', 'RK');
      const receipt = await tx.purchaseReceipt.create({
        data: {
          receiptNo,
          purchaseOrderId: BigInt(dto.purchaseOrderId),
          supplierId: locked.supplierId,
          totalAmount: receiptTotal,
          freight: round2(freight).toFixed(2),
          operatorId: BigInt(operator.sub),
          remark: dto.remark,
          items: {
            create: lines.map((l) => ({
              productId: l.productId,
              qty: Q(l.qty),
              unitPrice: Q(l.unitPrice),
              amount: l.amount,
            })),
          },
        },
        select: { id: true },
      });

      // 逐商品：锁商品行（均价并发）→ 加库存+流水（B1）→ 均价重算（A3/A6）→ 最近进价联动（C6）
      const today = new Date();
      for (const l of lines) {
        const pRows = await tx.$queryRaw<Array<{ avg_cost: string | null }>>`
          SELECT p.avg_cost::text AS avg_cost
          FROM products p WHERE p.id = ${BigInt(l.productId)} FOR UPDATE
        `;
        if (pRows.length === 0) throw new BizException(ERR.PRODUCT.NOT_FOUND, `商品 ${l.productId} 不存在`);
        const bookQty = await this.currentQty(tx, l.productId);

        await this.inventory.changeStock(tx, {
          productId: l.productId,
          changeQty: l.qty,
          bizType: INVENTORY_BIZ_TYPES.PURCHASE_IN,
          bizId: Number(receipt.id),
          operatorId: Number(operator.sub),
        });

        const newAvg = weightedAvgCost({
          bookQty,
          bookAvgCost: pRows[0].avg_cost,
          inboundQty: l.qty,
          inboundAmount: l.amount,
          freightShare: l.freightShare,
        });
        await tx.product.update({
          where: { id: BigInt(l.productId) },
          data: {
            avgCost: newAvg,
            lastCostPrice: Q(l.unitPrice),
            lastPurchaseDate: today,
            defaultSupplierId: locked.supplierId,
          },
        });
      }

      // 累计实收 + 单据状态推进（C2/C3：全部行收齐即完成，允许超收）
      for (const l of lines) {
        await tx.purchaseOrderItem.update({
          where: { id: l.poItem.id },
          data: { receivedQty: add(l.poItem.receivedQty, l.qty).toFixed(2) },
        });
      }
      const refreshed = await tx.purchaseOrderItem.findMany({
        where: { purchaseOrderId: BigInt(dto.purchaseOrderId) },
        select: { orderedQty: true, receivedQty: true },
      });
      const allDone = refreshed.every((i) => dec(i.receivedQty).gte(dec(i.orderedQty)));
      await tx.purchaseOrder.update({
        where: { id: BigInt(dto.purchaseOrderId) },
        data: { status: allDone ? 'completed' : 'partial' },
      });
    });

    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PURCHASE,
      action: LOG_ACTIONS.PURCHASE_RECEIPT,
      targetId: BigInt(dto.purchaseOrderId),
      targetDesc: `入库单 ${receiptNo}`,
      detail: { purchaseOrderId: dto.purchaseOrderId, subtotal: subtotal.toFixed(2), freight, lines: dto.items.length },
      ip,
    });
    return { receiptNo };
  }

  /** 免单直入（C5，管理员）：无采购单直接入库，成本/应付/最近进价口径与按单入库一致 */
  async directInbound(dto: DirectInboundDto, operator: JwtUserPayload, ip: string) {
    await this.assertSupplier(dto.supplierId);
    this.assertNoDuplicateProduct(dto.items.map((i) => i.productId));
    const amounts = dto.items.map((i) => calcLineAmount(i.qty, i.unitPrice));
    const subtotal = add(...amounts);
    const freight = dto.freight ?? '0';
    if (subtotal.isZero() && dec(freight).gt(0)) {
      throw new BizException(ERR.MONEY.INVALID, '全部明细为 0 元赠品时运费无法按金额摊销，请调整实收单价或运费记 0');
    }
    const freightShares = dec(freight).gt(0) ? allocateFreight(freight, amounts) : amounts.map(() => dec(0));

    let receiptNo = '';
    await this.prisma.$transaction(async (tx) => {
      receiptNo = await nextOrderNo(tx, 'purchase_receipts', 'RK');
      const receipt = await tx.purchaseReceipt.create({
        data: {
          receiptNo,
          supplierId: dto.supplierId,
          totalAmount: add(subtotal, freight).toFixed(2),
          freight: round2(freight).toFixed(2),
          operatorId: BigInt(operator.sub),
          remark: dto.remark ?? '免单直入',
          items: {
            create: dto.items.map((i, idx) => ({
              productId: i.productId,
              qty: Q(i.qty),
              unitPrice: Q(i.unitPrice),
              amount: amounts[idx],
            })),
          },
        },
        select: { id: true },
      });

      const lines = dto.items
        .map((i, idx) => ({ productId: i.productId, qty: i.qty, unitPrice: i.unitPrice, amount: amounts[idx], freightShare: freightShares[idx] }))
        .sort((a, b) => a.productId - b.productId);
      const today = new Date();
      for (const l of lines) {
        const pRows = await tx.$queryRaw<Array<{ avg_cost: string | null }>>`
          SELECT p.avg_cost::text AS avg_cost FROM products p WHERE p.id = ${BigInt(l.productId)} FOR UPDATE
        `;
        if (pRows.length === 0) throw new BizException(ERR.PRODUCT.NOT_FOUND, `商品 ${l.productId} 不存在`);
        const bookQty = await this.currentQty(tx, l.productId);
        await this.inventory.changeStock(tx, {
          productId: l.productId,
          changeQty: l.qty,
          bizType: INVENTORY_BIZ_TYPES.PURCHASE_IN,
          bizId: Number(receipt.id),
          operatorId: Number(operator.sub),
        });
        const newAvg = weightedAvgCost({
          bookQty,
          bookAvgCost: pRows[0].avg_cost,
          inboundQty: l.qty,
          inboundAmount: l.amount,
          freightShare: l.freightShare,
        });
        await tx.product.update({
          where: { id: BigInt(l.productId) },
          data: {
            avgCost: newAvg,
            lastCostPrice: Q(l.unitPrice),
            lastPurchaseDate: today,
            defaultSupplierId: dto.supplierId,
          },
        });
      }
    });

    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PURCHASE,
      action: LOG_ACTIONS.PURCHASE_DIRECT_INBOUND,
      targetDesc: `入库单 ${receiptNo}`,
      detail: { subtotal: subtotal.toFixed(2), freight, lines: dto.items.length },
      ip,
    });
    return { receiptNo };
  }

  // ---------------- 私有 ----------------


  // ---------------- 私有 ----------------

  private async assertSupplier(supplierId: number) {
    const s = await this.prisma.supplier.findUnique({ where: { id: BigInt(supplierId) }, select: { id: true } });
    if (!s) throw new BizException(ERR.PARTNER.SUPPLIER_NOT_FOUND, '所选供应商不存在');
  }

  private assertNoDuplicateProduct(productIds: number[]) {
    if (new Set(productIds).size !== productIds.length) {
      throw new BizException(ERR.VALIDATION.FAILED, '明细中存在重复商品，请合并同商品行');
    }
  }

  /** 事务内行锁采购单（FOR UPDATE） */
  private async lockPurchaseOrder(tx: Tx, id: number): Promise<{ status: string; supplierId: bigint; orderNo: string }> {
    const rows = await tx.$queryRaw<Array<{ status: string; supplier_id: bigint; order_no: string }>>`
      SELECT status::text AS status, supplier_id, order_no
      FROM purchase_orders WHERE id = ${BigInt(id)} FOR UPDATE
    `;
    if (rows.length === 0) throw new BizException(ERR.ORDER.NOT_EDITABLE, '采购单不存在或已被删除');
    return { status: rows[0].status, supplierId: rows[0].supplier_id, orderNo: rows[0].order_no };
  }

  /** 锁内读当前结存（无库存行视为 0；返回 canonical 文本喂 DecInput 运算） */
  private async currentQty(tx: Tx, productId: number): Promise<string> {
    const rows = await tx.$queryRaw<Array<{ qty: string | null }>>`
      SELECT i.qty::text AS qty FROM inventories i WHERE i.product_id = ${BigInt(productId)} FOR UPDATE
    `;
    return rows.length === 0 || rows[0].qty == null ? '0.00' : Q(rows[0].qty);
  }
}
