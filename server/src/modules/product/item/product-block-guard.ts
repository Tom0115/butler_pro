import { Prisma } from '../../../generated/prisma-client/client.js';
import { dec } from '../../../common/utils/money.js';
import { findReferencedProductIds } from './product-db.js';
import {
  assertProductNotBlocked,
  classifyProductDeleteBlock,
} from './product-delete-eligibility.js';

export async function assertProductNotBlockedByDb(
  tx: Prisma.TransactionClient,
  productId: bigint,
  qty: string | null,
  reason: 'unit' | 'delete',
): Promise<void> {
  const refCount = (await findReferencedProductIds(tx, [productId])).get(productId) ?? 0;
  const recordCount = await tx.inventoryRecord.count({ where: { productId } });
  const hasStock = qty != null && !dec(qty).isZero();
  const block = classifyProductDeleteBlock({ hasStock, recordCount, refCount });
  assertProductNotBlocked(
    block,
    { qty: qty == null ? null : String(dec(qty)), recordCount, refCount },
    reason,
  );
}
