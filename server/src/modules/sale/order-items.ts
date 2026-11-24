import { ERR } from '@butler/api-contracts';
import { BizException } from '../../common/exceptions/biz.exception.js';

export function assertNoDuplicateProductIds(
  productIds: string[],
  message = '明细中存在重复商品，请合并同商品行',
): void {
  if (new Set(productIds).size !== productIds.length) {
    throw new BizException(ERR.VALIDATION.FAILED, message);
  }
}
