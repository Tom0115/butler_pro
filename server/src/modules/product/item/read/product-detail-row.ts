import { ERR, INVENTORY_BIZ_TYPES } from '@butler/api-contracts';
import type { Prisma } from '../../../../generated/prisma-client/client.js';
import { BizException } from '../../../../common/exceptions/biz.exception.js';
import type { ProductDetailRow } from '../shared/product-dto.js';

export type ProductDetailDb = Pick<Prisma.TransactionClient, 'product'>;

export const PRODUCT_DETAIL_INCLUDE = {
  category: { select: { name: true } },
  brand: { select: { name: true } },
  unit: { select: { name: true } },
  inventory: { select: { qty: true } },

  inventoryRecords: {
    where: { bizType: INVENTORY_BIZ_TYPES.INIT },
    orderBy: { id: 'asc' },
    take: 1,
    select: { changeQty: true },
  },
} as const satisfies Prisma.ProductInclude;

export async function loadProductDetailRow(
  db: ProductDetailDb,
  id: bigint,
): Promise<ProductDetailRow> {
  const row = await db.product.findUnique({ where: { id }, include: PRODUCT_DETAIL_INCLUDE });
  if (!row) {
    throw new BizException(ERR.PRODUCT.NOT_FOUND, '商品不存在或已被删除');
  }
  return row;
}
