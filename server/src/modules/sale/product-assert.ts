import { ERR, type ProductNotFoundDetails } from '@butler/api-contracts';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { toWireId } from '../../common/utils/wire-id.js';

export const PRODUCT_DELETED_ON_WRITE = {
  code: ERR.PRODUCT.NOT_FOUND,
  message: '商品在提交瞬间被删除，请刷新后重新选择该商品',
};

const MESSAGE_LIMIT = 5;

export function productMissingMessage(productId: string): string {
  return `商品 ${productId} 不存在`;
}

export function missingProductIds(
  requestedIds: readonly (string | null | undefined)[],
  foundIds: readonly bigint[],
): string[] {
  const found = new Set(foundIds.map((id) => toWireId(id)));
  const requested = requestedIds.filter((id): id is string => id != null);
  return [...new Set(requested)].filter((id) => !found.has(id)).sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0));
}

export function assertProductsPresent(
  requestedIds: readonly (string | null | undefined)[],
  foundIds: readonly bigint[],
): void {
  const missing = missingProductIds(requestedIds, foundIds);
  if (missing.length === 0) return;
  const shown = missing.slice(0, MESSAGE_LIMIT).join('、');
  throw new BizException(ERR.PRODUCT.NOT_FOUND, productMissingMessage(shown), {
    missingProductIds: missing,
  } satisfies ProductNotFoundDetails);
}
