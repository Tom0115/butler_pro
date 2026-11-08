// ---------------------------------------------------------------------------
// 金额引擎公共出口：Decimal 计算内核 / 业务规则 / MoneyError。
// 定位：前后端共用的金额数值口径唯一实现（舍入配置、公式），随 @butler/api-contracts 一同发布
// （原独立包 @butler/money-core 已并入本子目录）；常量与形态谓词经同层 core/money.ts 再导出，
// wire 语义（zod schema、错误码）也在 core/money.ts——本文件只出口内核与公式，避免与 money.ts 重名。
// 包内部模块之间从具体文件导入、禁止从本 index 导入（同 structure.md 防循环导入约定）。
// ---------------------------------------------------------------------------

export { MoneyError } from './money-error.js';

export {
  // 共享隔离 Decimal 实例（precision 50 + half-up）：端上宽容适配层复用本实例，
  // 禁止自行 Decimal.clone，否则舍入口径漂移
  MoneyDecimal,
  type DecInput,
  dec,
  describe,
  add,
  sub,
  neg,
  mul,
  div,
  round2,
  round4,
  moneyText,
  moneyTextStrict,
  qtyText,
  costText,
  costTextStrict,
  toCents,
  fromCents,
} from './engine.js';

export { applyDiscountRate, lineAmount, taxOf, inclusiveSplit, invoiceReference, allocate } from './rules.js';
