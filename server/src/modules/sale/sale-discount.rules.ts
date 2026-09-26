import { dec, moneyText, round2, sub, type DecInput } from '../../common/utils/money.js';

/**
 * 整单优惠结算规则（REQUIREMENTS D8，纯函数可单测）：
 * - totalAmount 存折后净额（应收口径），discountAmount 存档让利额；折前价税合计 = 两者之和
 *   （2026-09-26 价税口径：gross 入参 = Σ行(金额 + 税额)，优惠从价税合计里扣）
 * - 优惠非负（负输入归 0）、上限钳制到折前价税合计（极值 = 收 0 元；前端同规则预钳，
 *   服务端兜底——抹零/手输都不可能让应收为负）
 * - 下游（FIFO 核销 / 应收余额 / 报表销售额与毛利）全部消费 totalAmount，净额口径自动成立
 * 金额（money.md string 模式）：入参 DecInput（契约即 canonical 文本），比较一律 Decimal
 * 精确比较，出口三者均为 canonical 两位文本。
 */
export function applyOrderDiscount(grossInput: DecInput, discountInput: DecInput): {
  gross: string;
  discount: string;
  net: string;
} {
  const gross = round2(grossInput);
  let discount = round2(discountInput);
  if (discount.isNegative()) discount = dec('0');
  if (discount.gt(gross)) discount = gross;
  return {
    gross: moneyText(gross),
    discount: moneyText(discount),
    net: moneyText(sub(gross, discount)),
  };
}
