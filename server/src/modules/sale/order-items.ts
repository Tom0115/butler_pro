import { ERR } from '@butler/api-contracts';
import { BizException } from '../../common/exceptions/biz.exception.js';

export const LINE_PRICE_INCONSISTENT = { code: ERR.VALIDATION.FAILED, message: '折前价、折扣率、折后价不一致' };
export const CUSTOM_PRODUCT_UNIT_REQUIRED = { code: ERR.VALIDATION.FAILED, message: '自定义商品需填写单位' };

export function assertNoDuplicateProductIds(
  productIds: string[],
  message = '明细中存在重复商品，请合并同商品行',
): void {
  if (new Set(productIds).size !== productIds.length) {
    throw new BizException(ERR.VALIDATION.FAILED, message);
  }
}
