import { ERR, PAYMENT_METHODS } from '@butler/api-contracts';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { dec, round2 } from '../../common/utils/money.js';

/**
 * 销售收款结算规则（REQUIREMENTS D3，纯函数可单测）：
 * - 赊账（credit）：实收强制 0，且必须先选客户
 * - 实收 0 且非赊账 → 视为现结收清
 * - 实收不足合计 → 部分收款（需选客户，差额挂应收）
 * - 实收超合计按收清处理（让利走改价，不收超出金额）
 * 金额比较一律 Decimal 精确比较，不用浮点。
 */
export function settlePayment(args: {
  method: 'cash' | 'wechat' | 'alipay' | 'bank' | 'credit';
  paidInput: number;
  total: number;
  hasCustomer: boolean;
}): { paidAmount: number; paymentStatus: 'unpaid' | 'partial' | 'paid' } {
  const total = round2(args.total);
  let paid = args.method === PAYMENT_METHODS.CREDIT ? dec(0) : round2(args.paidInput);
  if (args.paidInput === 0 && args.method !== PAYMENT_METHODS.CREDIT) {
    paid = total;
  }
  if (paid.gt(total)) paid = total;
  if ((args.method === PAYMENT_METHODS.CREDIT || paid.lt(total)) && !args.hasCustomer) {
    throw new BizException(ERR.VALIDATION.FAILED, '赊账或部分收款必须先选择客户');
  }
  const paymentStatus = paid.gte(total) ? 'paid' : paid.gt(0) ? 'partial' : 'unpaid';
  return { paidAmount: paid.toNumber(), paymentStatus };
}
