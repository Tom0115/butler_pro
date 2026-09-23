// ---------------------------------------------------------------------------
// @butler/money-core 公共出口：金额常量 / 形态校验 / Decimal 计算内核 / 业务规则。
// 定位：前后端共用的金额口径唯一实现（舍入配置、公式、常量、形态校验）；
// wire 语义（zod schema、错误码）仍归 @butler/api-contracts，从本包导入常量与谓词。
// 包内部模块之间从具体文件导入、禁止从本 index 导入（同 structure.md 防循环导入约定）。
// ---------------------------------------------------------------------------

export {
  MAX_MONEY_2,
  MAX_MONEY_4,
  MIN_DISCOUNT_RATE,
  MAX_DISCOUNT_RATE,
} from './constants.js';
export type { MoneyScale } from './constants.js';

export { isMoneyTextShape, isMoneyTextInRange, isCanonicalMoneyText } from './shape.js';

export { MoneyError } from './money-error.js';

export {
  // 共享隔离 Decimal 实例（precision 50 + half-up）：端上宽容适配层复用本实例，
  // 禁止自行 Decimal.clone，否则舍入口径漂移
  MoneyDecimal,
  type DecInput,
  dec,
  add,
  sub,
  neg,
  mul,
  div,
  round2,
  round4,
  moneyText,
  qtyText,
  costText,
  toCents,
  fromCents,
} from './engine.js';

export { applyDiscountRate, lineAmount, allocate } from './rules.js';

export {
  adjustPrice,
  isValidPriceText,
  type PriceAdjust,
  type PriceAdjustMode,
  type PriceAdjustSign,
  type PriceRounding,
} from './price-adjust.js';
