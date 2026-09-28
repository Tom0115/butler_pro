import { ERR, PAYMENT_METHODS } from '@butler/api-contracts';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { dec, round2, type DecInput } from '../../common/utils/money.js';

/**
 * 销售收款结算规则（REQUIREMENTS D3/E3，纯函数可单测；2026-09-28 金额驱动定稿）：
 * 结算方式不再人工选择——实收金额按字面入账，唯一时点 = 提交收银：
 * - 实收 = 应收 → 收清（派生标记现结）
 * - 0 ≤ 实收 < 应收 → 差额挂应收（派生标记赊账；必须选客户，散客不可赊 D3）
 * - 实收 > 应收钳制回收清（让利走改价/优惠，不收超出金额）；负输入防御性按 0
 * 落库 paymentMethod 为派生标记（报表分组/送货单脚注用，不参与金额计算）；
 * 渠道四值（wechat 等）为历史存量仅展示。现结流水的 method 恒 cash（实收的钱不问渠道，E3）。
 * 金额（money.md string 模式）：入参 DecInput（契约即 canonical 文本），
 * 比较一律 Decimal 精确比较，出口 paidAmount 为 canonical 两位文本。
 */
export function settlePayment(args: {
  paidInput: DecInput;
  total: DecInput;
  hasCustomer: boolean;
}): {
  paidAmount: string;
  paymentStatus: 'unpaid' | 'partial' | 'paid';
  paymentMethod: 'cash' | 'credit';
} {
  const total = round2(args.total);
  let paid = round2(dec(args.paidInput));
  if (paid.lt(0)) paid = dec('0');
  if (paid.gt(total)) paid = total;
  if (paid.lt(total) && !args.hasCustomer) {
    throw new BizException(ERR.VALIDATION.FAILED, '赊账或部分收款必须先选择客户');
  }
  const paymentStatus = paid.gte(total) ? 'paid' : paid.gt(0) ? 'partial' : 'unpaid';
  return {
    paidAmount: paid.toFixed(2),
    paymentStatus,
    paymentMethod: paid.gte(total) ? PAYMENT_METHODS.CASH : PAYMENT_METHODS.CREDIT,
  };
}
