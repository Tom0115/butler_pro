import { INVENTORY_BIZ_TYPES } from '@butler/api-contracts';
import { negateQuantity } from '@butler/money-kernel';
import { Prisma } from '../../generated/prisma-client/client.js';
import { InventoryService } from '../inventory/stock/inventory.service.js';

export type SaleStockBizType =
  | typeof INVENTORY_BIZ_TYPES.SALE_OUT
  | typeof INVENTORY_BIZ_TYPES.REVERSE_SALE
  | typeof INVENTORY_BIZ_TYPES.SALE_RETURN
  | typeof INVENTORY_BIZ_TYPES.REVERSE_RETURN;

const NEGATIVE_BIZ: ReadonlySet<SaleStockBizType> = new Set([
  INVENTORY_BIZ_TYPES.SALE_OUT,
  INVENTORY_BIZ_TYPES.REVERSE_RETURN,
]);

export async function moveSaleStock(
  tx: Prisma.TransactionClient,
  inventory: InventoryService,
  docId: bigint,
  bizType: SaleStockBizType,
  lines: ReadonlyArray<{ productId: bigint | null; qty: string | Prisma.Decimal }>,
  operatorId: bigint,
  remark?: string,
): Promise<void> {
  const ordered = lines
    .filter((l): l is { productId: bigint; qty: string | Prisma.Decimal } => l.productId != null)
    .sort((a, b) => (a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : 0));
  for (const l of ordered) {
    await inventory.changeStock(tx, {
      productId: l.productId,
      changeQty: NEGATIVE_BIZ.has(bizType) ? negateQuantity(l.qty) : l.qty,
      bizType,
      bizId: docId,
      operatorId,
      remark,
    });
  }
}
