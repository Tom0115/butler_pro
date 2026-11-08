// ---------------------------------------------------------------------------
// 金额常量（唯一事实源）：DB 位宽上限与业务规则范围。
// 传输层始终为 canonical 十进制文本；计算层（engine）经 new Decimal 消费。
// 契约包（@butler/api-contracts）从本模块再导出，保持契约面稳定。
// ---------------------------------------------------------------------------

// 金额值域上限（canonical 文本）：round2/guard2 按 decimal(12,2) 封顶
export const MAX_MONEY_2 = '9999999999.99';
// 成本/均价上限（canonical 文本）：round4/guard4 用。注：当前 schema 里**没有**
// decimal(12,4) 字段（成本/毛利/均价未采用，见 backend.md 首段），这是为将来预留的
// 4 位小数工厂；取值刻意严于 numeric(12,4) 的真实上限（99999999.9999），
// 保 6 位整数位的保守护栏。
export const MAX_MONEY_4 = '999999.9999';

// 金额文本位宽语义：2 = 金额/数量（decimal(12,2)）；4 = 成本/均价（decimal(12,4)）
export type MoneyScale = 2 | 4;

// 折扣率合法范围（百分比语义，100 = 无折扣；免费 0 与负折扣不合法）
export const MIN_DISCOUNT_RATE = 0.01;
export const MAX_DISCOUNT_RATE = 100;

// 常用税率候选（%，价外税口径）：开单候选下拉的展示清单——13 货物 / 9 农产品等 /
// 6 服务 / 3 与 1 小规模征收率 / 0 不加收。纯参考非输入约束：税率自由输入 0–100 两位
// 小数（范围与精度由契约 taxRateSchema 把关），系统不判断税率合法性——填几加收几，
// 内核 taxOf 只做 0–100 范围护栏
export const TAX_RATE_OPTIONS = [13, 9, 6, 3, 1, 0] as const;
export type TaxRate = (typeof TAX_RATE_OPTIONS)[number];
// 默认 0 = 默认不加收（2026-09-26 语义正名）：不预设免税政策语义，仅表示本行无价外
// 加收；要加收时开单手选或自输税率，税额计入应收。默认值落在候选清单内（money.test.ts 守卫）
export const DEFAULT_TAX_RATE = 0;
