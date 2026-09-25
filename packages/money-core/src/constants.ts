// ---------------------------------------------------------------------------
// 金额常量（唯一事实源）：DB 位宽上限与业务规则范围。
// 传输层始终为 canonical 十进制文本；计算层（engine）经 new Decimal 消费。
// 契约包（@butler/api-contracts）从本模块再导出，保持契约面稳定。
// ---------------------------------------------------------------------------

// DB decimal(12,2) 上限（canonical 文本）
export const MAX_MONEY_2 = '9999999999.99';
// DB decimal(12,4) 上限（成本/均价）
export const MAX_MONEY_4 = '999999.9999';

// 金额文本位宽语义：2 = 金额/数量（decimal(12,2)）；4 = 成本/均价（decimal(12,4)）
export type MoneyScale = 2 | 4;

// 折扣率合法范围（百分比语义，100 = 无折扣；免费 0 与负折扣不合法）
export const MIN_DISCOUNT_RATE = 0.01;
export const MAX_DISCOUNT_RATE = 100;

// 法定税率枚举（%，不含税价口径）：成交价为裸价、要票时价外加收的票面税率。
// 13 货物 / 9 农产品等 / 6 服务 / 3 与 1 小规模征收率 / 0 免税（税额恒 0）。
// 枚举校验在契约层（taxRateSchema），内核 taxOf 只做 0–100 范围护栏
export const TAX_RATE_OPTIONS = [13, 9, 6, 3, 1, 0] as const;
export type TaxRate = (typeof TAX_RATE_OPTIONS)[number];
// 默认 0（免税，2026-09-25）：零售常态不开票，税额列默认 0 无噪声；要票客户开单时手选税率。
// D10 上线日初版默认 13，同日修订为 0——默认值必须落在枚举内（money.test.ts 守卫）
export const DEFAULT_TAX_RATE = 0;
