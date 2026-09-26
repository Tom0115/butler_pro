import { Injectable } from '@nestjs/common';
import { INVENTORY_BIZ_TYPES } from '@butler/api-contracts';
import { Prisma } from '../../generated/prisma-client/client.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { neg } from '../../common/utils/money.js';

/**
 * 销售出库管道（REQUIREMENTS D1/B1/A4）：
 * 逐商品（id 序）锁商品行读均价 → 扣库存（sale_out，不足拦截 D2）→ 回写该行成本快照（A4）。
 * 调用方处于自己的事务内；快照回写依赖"单据行已存在"（行 id 由调用方保证先建行）。
 * 即时出库与待出库执行出库共用本管道。
 */

type Tx = Prisma.TransactionClient;

/** 出库行（金额已按 money.md 口径折算：qty/unitPrice/amount/taxAmount 为 canonical 两位文本） */
export interface SaleOutboundLine {
  /** null = 自定义行（非库存商品，不出库不扣库存不记成本） */
  productId: number | null;
  productName?: string | null; // 自定义行手打名称快照
  unitName?: string | null; // 自定义行手输单位快照
  /** 档案售价快照（行创建时点 sale_price；自定义行 null）——仅建行时落库，出库管道不消费 */
  listPrice?: string | null;
  qty: string;
  unitPrice: string;
  discountRate: number;
  /** 行级税率存档（自由输入 0–100，0 = 不加收）；出库管道不消费，仅随建行落库 */
  taxRate: number;
  amount: string;
  /** 行税额快照 = round2(amount × taxRate/100)，计入应收（应收 = Σ(金额 + 税额) − 优惠）；出库管道不消费，仅随建行落库 */
  taxAmount: string;
  remark: string | null;
}

@Injectable()
export class SaleOutboundService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
  ) {}

  async outbound(tx: Tx, orderId: number, lines: SaleOutboundLine[], operatorId: number): Promise<void> {
    const rows = await tx.salesOrderItem.findMany({
      where: { salesOrderId: BigInt(orderId) },
      select: { id: true, productId: true },
    });
    const rowIdByProduct = new Map<number, bigint>();
    for (const r of rows) {
      if (r.productId != null) rowIdByProduct.set(Number(r.productId), r.id);
    }

    for (const l of lines) {
      // 自定义行（非库存商品）：不出库、不扣库存、不记成本快照
      if (l.productId == null) continue;
      const pRows = await tx.$queryRaw<Array<{ avg_cost: string | null }>>`
        SELECT p.avg_cost::text AS avg_cost FROM products p WHERE p.id = ${BigInt(l.productId)} FOR UPDATE
      `;
      const avgCost = pRows[0]?.avg_cost ?? null; // decimal 文本直写，避免 number 往返
      await this.inventory.changeStock(tx, {
        productId: l.productId,
        changeQty: neg(l.qty),
        bizType: INVENTORY_BIZ_TYPES.SALE_OUT,
        bizId: orderId,
        operatorId,
      });
      const rowId = rowIdByProduct.get(l.productId);
      if (rowId != null) {
        await tx.salesOrderItem.update({
          where: { id: rowId },
          data: { costPrice: avgCost },
        });
      }
    }
  }
}
