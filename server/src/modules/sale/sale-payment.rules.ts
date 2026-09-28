import { ERR, PAYMENT_METHODS, type PaymentMethod } from '@butler/api-contracts';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { dec, round2, type DecInput } from '../../common/utils/money.js';

/**
 * 销售收款结算规则（REQUIREMENTS D3，纯函数可单测）：
 * - 赊账（credit）：实收强制 0，且必须先选客户
 * - 实收 0 且非赊账 → 视为现结收清
 * - 实收不足合计 → 部分收款（需选客户，差额挂应收）
 * - 实收超合计按收清处理（让利走改价，不收超出金额）
 * 结算方式二态化（2026-09-27）：新输入只有 cash/credit，method 取 PaymentMethod
 * 宽域是为兼容 DB 存量值（历史单可能存 wechat 等渠道，非 credit 语义等价现结）。
 * 唯一时点 = 提交收银（2026-09-28 两态化：开单即出库，无草稿/执行两段）。
 * 金额（money.md string 模式）：入参 DecInput（契约即 canonical 文本），
 * 比较一律 Decimal 精确比较，出口 paidAmount 为 canonical 两位文本。
 */
export function settlePayment(args: {
  method: PaymentMethod;
  paidInput: DecInput;
  total: DecInput;
  hasCustomer: boolean;
}): { paidAmount: string; paymentStatus: 'unpaid' | 'partial' | 'paid' } {
  const total = round2(args.total);
  const input = dec(args.paidInput);
  let paid = args.method === PAYMENT_METHODS.CREDIT ? dec('0') : round2(input);
  if (input.isZero() && args.method !== PAYMENT_METHODS.CREDIT) {
    paid = total;
  }
  if (paid.gt(total)) paid = total;
  if ((args.method === PAYMENT_METHODS.CREDIT || paid.lt(total)) && !args.hasCustomer) {
    throw new BizException(ERR.VALIDATION.FAILED, '赊账或部分收款必须先选择客户');
  }
  const paymentStatus = paid.gte(total) ? 'paid' : paid.gt(0) ? 'partial' : 'unpaid';
  return { paidAmount: paid.toFixed(2), paymentStatus };
}
