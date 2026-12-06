import { SALE_ITEM_KIND, type SaleItemInput } from '@butler/api-contracts';
import { Prisma } from '../../generated/prisma-client/client.js';
import { toDbId } from '../../common/utils/wire-id.js';
import { lockProductsForEdit } from '../product/item/product-lock.js';

export async function lockSaleProducts(
  tx: Prisma.TransactionClient,
  ...groups: Array<ReadonlyArray<SaleItemInput | { productId: bigint | null }>>
): Promise<void> {
  const ids = new Set<bigint>();
  for (const group of groups) {
    for (const item of group) {
      if ('kind' in item) {
        if (item.kind === SALE_ITEM_KIND.STANDARD) ids.add(toDbId(item.productId));
      } else if (item.productId != null) {
        ids.add(item.productId);
      }
    }
  }
  await lockProductsForEdit(tx, ids);
}
