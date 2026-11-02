import { ERR } from '@butler/api-contracts';
import { BizException } from '../exceptions/biz.exception.js';

// 单据明细防重：同一商品出现多行会让库存与金额重复计算，销售/采购/入库/退货在进事务前统一拦截
export function assertNoDuplicateProductIds(
  productIds: number[],
  message = '明细中存在重复商品，请合并同商品行',
): void {
  if (new Set(productIds).size !== productIds.length) {
    throw new BizException(ERR.VALIDATION.FAILED, message);
  }
}
