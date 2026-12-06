import { SALE_ITEM_KIND, type SaleItemInput, type ErrorCode } from '@butler/api-contracts';
import { Prisma } from '../../generated/prisma-client/client.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { toDbId } from '../../common/utils/wire-id.js';
import { lockProductsForEdit } from '../product/item/product-lock.js';
import { ORDER_VERSION_CONFLICT } from './sale-guard.js';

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

export function assertDocEditable(
  doc: { status: string; version: number },
  isEditable: (status: string) => boolean,
  expectedVersion: number | undefined,
  opts: { code: ErrorCode; message: string },
): void {
  if (!isEditable(doc.status)) throw new BizException(opts.code, opts.message);
  if (expectedVersion !== undefined && doc.version !== expectedVersion) {
    throw new BizException(ORDER_VERSION_CONFLICT.code, ORDER_VERSION_CONFLICT.message, {
      currentVersion: doc.version,
      expectedVersion,
    });
  }
}
