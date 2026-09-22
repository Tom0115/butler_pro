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
import { FundLedgerService } from '../fund/fund-ledger.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { nextOrderNo } from '../../common/utils/order-no.js';
import { add, dec, round2, type DecInput } from '../../common/utils/money.js';
import { allocateFreight, calcLineAmount, weightedAvgCost } from './purchase-calc.js';
import { assertSupplierExists, lockPurchaseOrder } from './purchase-lock.js';
import { assertNoDuplicateProductIds } from '../../common/utils/order-items.js';
import { OperationLogService } from '../system/operation-log.service.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';

/**
 * 采购入库用例（REQUIREMENTS C3~C6）：
 * 货到确认（按单/分批）与免单直入共用同一条入库管道：
 * 锁单 → 生成入库批次 → 逐商品（id 序防死锁）应用 applyInboundLine 管道：
 * 锁商品行 → 加库存+流水（B1）→ 均价重算（A3+A6，purchase-calc）→
 * 最近进价/最近入库/默认供应商联动（C6）→ 应付生成后 FIFO 重算该供应商全部单据
 * 付款状态（E5，经 FundLedgerService——开单预付在此自动核销）。
 * 金额/数量（money.md string 模式）：契约入参即 canonical 文本，全程 DecInput 运算，
 * 落库/响应均为 canonical 文本，禁止 Number() 往返。
 */

type Tx = Prisma.TransactionClient;

const Q = (n: DecInput) => round2(n).toFixed(2);

/** 入库管道单行输入（金额已折算，qty/unitPrice/amount 为 canonical 文本） */
interface InboundLine {
  productId: number;
  qty: string;
  unitPrice: string;
  amount: string;
  freightShare: Decimal;
}

@Injectable()
export class PurchaseInboundService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly ledger: FundLedgerService,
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
    const freightShares = dec(freight).gt(0) ? allocateFreight(freight, amounts) : amounts.map(() => dec('0'));
    const receiptTotal = add(subtotal, freight).toFixed(2);

    let receiptNo = '';
    await this.prisma.$transaction(async (tx) => {
      const locked = await lockPurchaseOrder(tx, dto.purchaseOrderId);
      if (locked.status !== 'in_transit' && locked.status !== 'partial') {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '该采购单当前状态不可入库确认');
      }
      const poItems = await tx.purchaseOrderItem.findMany({
        where: { purchaseOrderId: BigInt(dto.purchaseOrderId) },
      });
      const itemById = new Map(poItems.map((i) => [Number(i.id), i]));

      // 校验提交行归属并累计实收（允许超收赠品，C3）
      const lines: Array<InboundLine & { poItemId: bigint; orderedReceivedQty: Decimal }> = dto.items.map((i, idx) => {
        const poItem = itemById.get(i.itemId);
        if (!poItem) throw new BizException(ERR.VALIDATION.FAILED, `入库明细行 ${i.itemId} 不属于该采购单`);
        return {
          poItemId: poItem.id,
          orderedReceivedQty: poItem.receivedQty,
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
        await this.applyInboundLine(tx, l, {
          supplierId: locked.supplierId,
          bizId: Number(receipt.id),
          operatorId: Number(operator.sub),
          today,
        });
      }

      // 累计实收 + 单据状态推进（C2/C3：全部行收齐即完成，允许超收）
      for (const l of lines) {
        await tx.purchaseOrderItem.update({
          where: { id: l.poItemId },
          data: { receivedQty: add(l.orderedReceivedQty, l.qty).toFixed(2) },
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
      // 应付已生成/增加：FIFO 重算该供应商全部单据付款状态（E5，开单预付在此核销）
      await this.ledger.recalcSupplierOrders(tx, Number(locked.supplierId));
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
    await assertSupplierExists(this.prisma, dto.supplierId);
    assertNoDuplicateProductIds(dto.items.map((i) => i.productId));
    const amounts = dto.items.map((i) => calcLineAmount(i.qty, i.unitPrice));
    const subtotal = add(...amounts);
    const freight = dto.freight ?? '0';
    if (subtotal.isZero() && dec(freight).gt(0)) {
      throw new BizException(ERR.MONEY.INVALID, '全部明细为 0 元赠品时运费无法按金额摊销，请调整实收单价或运费记 0');
    }
    const freightShares = dec(freight).gt(0) ? allocateFreight(freight, amounts) : amounts.map(() => dec('0'));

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

      const lines: InboundLine[] = dto.items
        .map((i, idx) => ({ productId: i.productId, qty: i.qty, unitPrice: i.unitPrice, amount: amounts[idx], freightShare: freightShares[idx] }))
        .sort((a, b) => a.productId - b.productId);
      const today = new Date();
      for (const l of lines) {
        await this.applyInboundLine(tx, l, {
          supplierId: dto.supplierId,
          bizId: Number(receipt.id),
          operatorId: Number(operator.sub),
          today,
        });
      }
      // 免单直入同样生成应付：FIFO 重算该供应商单据付款状态（E5）
      await this.ledger.recalcSupplierOrders(tx, dto.supplierId);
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

  /**
   * 单行入库管道（按单确认与免单直入共用）：
   * 锁商品行读均价 → 加库存+流水（B1）→ 均价重算（A3/A6）→ 最近进价/最近入库/默认供应商联动（C6）。
   */
  private async applyInboundLine(
    tx: Tx,
    line: InboundLine,
    ctx: { supplierId: bigint | number; bizId: number; operatorId: number; today: Date },
  ): Promise<void> {
    const pRows = await tx.$queryRaw<Array<{ avg_cost: string | null }>>`
      SELECT p.avg_cost::text AS avg_cost
      FROM products p WHERE p.id = ${BigInt(line.productId)} FOR UPDATE
    `;
    if (pRows.length === 0) throw new BizException(ERR.PRODUCT.NOT_FOUND, `商品 ${line.productId} 不存在`);
    const bookQty = await this.currentQty(tx, line.productId);

    await this.inventory.changeStock(tx, {
      productId: line.productId,
      changeQty: line.qty,
      bizType: INVENTORY_BIZ_TYPES.PURCHASE_IN,
      bizId: ctx.bizId,
      operatorId: ctx.operatorId,
    });

    const newAvg = weightedAvgCost({
      bookQty,
      bookAvgCost: pRows[0].avg_cost,
      inboundQty: line.qty,
      inboundAmount: line.amount,
      freightShare: line.freightShare,
    });
    await tx.product.update({
      where: { id: BigInt(line.productId) },
      data: {
        avgCost: newAvg,
        lastCostPrice: Q(line.unitPrice),
        lastPurchaseDate: ctx.today,
        defaultSupplierId: ctx.supplierId,
      },
    });
  }

  /** 锁内读当前结存（无库存行视为 0；返回 canonical 文本喂 DecInput 运算） */
  private async currentQty(tx: Tx, productId: number): Promise<string> {
    const rows = await tx.$queryRaw<Array<{ qty: string | null }>>`
      SELECT i.qty::text AS qty FROM inventories i WHERE i.product_id = ${BigInt(productId)} FOR UPDATE
    `;
    return rows.length === 0 || rows[0].qty == null ? '0.00' : Q(rows[0].qty);
  }
}
