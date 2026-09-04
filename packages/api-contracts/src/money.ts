import { z } from 'zod';

// ---------------------------------------------------------------------------
// 金额契约模块（9.10 钱相关设计；铁律 4：跨端常量唯一来源）：
// 位宽/折扣率常量、形态/值域纯字符串谓词、zod schema 工厂三合一的唯一事实源，
// 与 server/src/common/utils/money.ts（计算内核）成对。
//
// wire 形态：十进制文本（元）——"12.34"、"6"、"0.05"；最多 2 位小数；负数仅限带符号场景。
// 服务端内部运算走 Decimal（server money.ts，strict string 模式：number 禁入金额域）；
// 比率（折扣率）保持 number；FIFO 核销保持整数分（内部实现，不经 wire）。
//
// 本模块全程无浮点：金额/数量的形态与值域校验一律纯字符串判断（正则 + 位数规则）；
// number 入参的唯一触点 normalizeMoneyInput 也只做 String(v) 文本形态归一，
// 不做任何算术（零浮点运算）。
//
// 单一事实源（2026-09-05 消双轨）：下方 isMoneyTextShape / isMoneyTextInRange /
// isCanonicalMoneyText 是金额文本形态与值域规则的唯一实现，本模块各 schema 的 refine
// 与 server money.ts 的 dec() 形态预检共用——两层规则不可能漂移。
//
// 两侧不对称是刻意设计：
// - 请求体（输入工厂）：number 入参自动归一为两位文本（前端渐进迁移 InputNumber
//   stringMode 期间零破坏）；超精度（如 4.805）、指数（1e21）、NaN/Infinity 等非数字
//   文本形态原样透传交给校验拒绝，绝不静默取整。
// - 响应体（DTO 工厂）：只接受 canonical 固定位数文本，绝不归一——服务端任何一处漏改
//   （仍发 number / 非规范形态）在 dev 运行时校验立即整页暴露，而不是被静默吞掉。
// ---------------------------------------------------------------------------

/** DB decimal(12,2) 上限（canonical 文本；server 侧 new Decimal 直接消费） */
export const MAX_MONEY_2 = '9999999999.99';
/** DB decimal(12,4) 上限（成本/均价） */
export const MAX_MONEY_4 = '999999.9999';

/** 金额文本位宽语义：2 = 金额/数量（decimal(12,2)）；4 = 成本/均价（decimal(12,4)） */
export type MoneyScale = 2 | 4;

/** 折扣率合法范围（百分比语义，100 = 无折扣；免费 0 与负折扣不合法）。
 *  schema 校验（discountRateSchema）与 server 计算（applyDiscountRate）共用的单一事实源。 */
export const MIN_DISCOUNT_RATE = 0.01;
export const MAX_DISCOUNT_RATE = 100;

// ---------------------------------------------------------------------------
// 形态/值域谓词（纯字符串，零依赖零浮点；schema 与 server 共用的规则唯一实现）
// ---------------------------------------------------------------------------

/** 形态白名单（按位宽参数化）：可选负号 + 整数 + 可选 1~maxScale 位小数
 *  （拒绝 "1e3"/"+5"/".5"/"5."/" 12"/空白/超小数位） */
const MONEY_SHAPE_RES: Record<MoneyScale, RegExp> = {
  2: /^-?\d+(\.\d{1,2})?$/,
  4: /^-?\d+(\.\d{1,4})?$/,
};

/** canonical 固定位数形态：小数位恰为 scale 位（"12.00"；拒绝 "12"/"12.0"/"-0.00"） */
const MONEY_CANONICAL_RES: Record<MoneyScale, RegExp> = {
  2: /^-?\d+\.\d{2}$/,
  4: /^-?\d+\.\d{4}$/,
};

/** 上限常量的整数部分位数（值域 = DB 位宽）：scale 2 → 10；scale 4 → 6 */
const MONEY_INT_DIGIT_LIMITS: Record<MoneyScale, number> = {
  2: MAX_MONEY_2.split('.')[0].length,
  4: MAX_MONEY_4.split('.')[0].length,
};

/**
 * 值域护栏（纯字符串，零浮点）：形态正则已保证 [可选负号][整数][.≤scale位小数]，
 * 因此 |v| ≤ 上限 ⟺ 去前导零后整数部分位数 ≤ 上限整数位数——
 * 10 位整数部分的最大可能值就是 9999999999.99 = 上限本身，11 位必 ≥ 10000000000 超限。
 */
export function isMoneyTextInRange(value: string, scale: MoneyScale): boolean {
  const intPart = value.replace(/^-/, '').split('.')[0].replace(/^0+/, '');
  return intPart.length <= MONEY_INT_DIGIT_LIMITS[scale];
}

/** 形态白名单谓词（wire 输入与 server 计算层预检共用）：字符集 + 小数位上限，
 *  不含符号与值域语义——符号是字段级策略（refine 层决定），值域由 isMoneyTextInRange 单独校验。
 *  显式 typeof 守卫：RegExp.test 会对非字符串做隐式 String() 转换（test(12) === test("12")），必须先行拦截 */
export function isMoneyTextShape(value: string, maxScale: MoneyScale): boolean {
  if (typeof value !== 'string') return false;
  return MONEY_SHAPE_RES[maxScale].test(value);
}

/** canonical 谓词（DTO 工厂与序列化出口契约共用）：固定位数形态 + 拒绝 "-0.00"/"-0.0000" + 值域 */
export function isCanonicalMoneyText(value: string, scale: MoneyScale): boolean {
  if (typeof value !== 'string' || !MONEY_CANONICAL_RES[scale].test(value)) return false;
  if (value === `-0.${'0'.repeat(scale)}`) return false;
  return isMoneyTextInRange(value, scale);
}

/** number/text 双向归一（number 入参的唯一触点，零浮点运算）：
 * number 经 String() 得到其最短十进制表示（= 用户输入的十进制语义，
 * "12.3"、"12"、"0.05"；NaN/Infinity/指数形态如 "1e+21" 不匹配白名单），
 * 形态合法则补零对齐固定两位（"12.3"→"12.30"、"12"→"12.00"）；
 * 超精度（4.805 → "4.805" 三位小数）不匹配 → 原样透传交由校验拒绝，绝不静默取整。
 * 字符串入参不经本函数，与 number 归一后的文本走完全相同的校验规则。 */
function normalizeMoneyInput(v: unknown): unknown {
  if (typeof v !== 'number') return v;
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(v));
  if (!m) return v;
  const sign = m[1] ?? '';
  const int = m[2] ?? '';
  const frac = m[3] ?? '';
  return `${sign}${int}.${frac.padEnd(2, '0')}`;
}

// ---------------------------------------------------------------------------
// 请求体输入工厂（容差：number 归一为文本）
// ---------------------------------------------------------------------------

/** 非负金额（元，decimal(12,2)）：价格、金额、运费、收付金额等 */
export const moneySchema = (msg = '金额必须是最多两位小数的数字（不能为负）') =>
  z
    .preprocess(normalizeMoneyInput, z.string())
    .refine((v) => isMoneyTextShape(v, 2), msg)
    .refine((v) => !v.startsWith('-'), '金额不能为负')
    .refine((v) => isMoneyTextInRange(v, 2), '金额超出允许范围');

/** 带符号金额：期初往来余额、盘点差异等（负 = 预付/多收/盘亏） */
export const signedMoneySchema = (msg = '金额必须是最多两位小数的数字') =>
  z
    .preprocess(normalizeMoneyInput, z.string())
    .refine((v) => isMoneyTextShape(v, 2), msg)
    .refine((v) => isMoneyTextInRange(v, 2), '金额超出允许范围');

/** 数量（decimal(12,2)，语义独立于金额：计量值会累加进库存）：口径与金额一致 */
export const quantitySchema = signedMoneySchema;

/** 折扣率（比率是计算参数非计量值，保持 number）：百分比语义，0.01–100，最多两位小数。
 *  范围常量 = 上方 MIN/MAX_DISCOUNT_RATE（与 server applyDiscountRate 单一事实源）；
 *  小数位判断用 String(v) 纯文本规则（零浮点）；NaN/Infinity 由 z.number() 直接拒绝。
 *  注意不能用 normalizeMoneyInput——它会把合法 number 归一成文本，z.number() 必然拒绝。 */
export const discountRateSchema = () =>
  z
    .number()
    .min(MIN_DISCOUNT_RATE, '折扣率不合法')
    .max(MAX_DISCOUNT_RATE, '折扣率不合法')
    .refine((v) => /^\d+(\.\d{1,2})?$/.test(String(v)), '最多两位小数');

// ---------------------------------------------------------------------------
// 响应体 DTO 工厂（严格：只接受 canonical 固定位数文本，不归一）
// 服务端序列化唯一出口见 server money.ts 的 moneyText/qtyText/costText。
// ---------------------------------------------------------------------------

/** canonical DTO 公共件：形态 + -0 拒绝 + 值域，规则全部来自 isCanonicalMoneyText */
function canonicalDto(scale: MoneyScale, msg: string) {
  return z.string().refine((v) => isCanonicalMoneyText(v, scale), msg);
}

/** 非负金额 DTO：固定两位小数文本 */
export const moneyDtoSchema = (msg = '金额文本必须为两位小数字符串') =>
  canonicalDto(2, msg).refine((v) => !v.startsWith('-'), '金额不能为负');

/** 带符号金额 DTO：固定两位小数文本 */
export const signedMoneyDtoSchema = (msg = '金额文本必须为两位小数字符串') =>
  canonicalDto(2, msg);

/** 数量 DTO：固定两位小数文本（可负：盘点差异等） */
export const quantityDtoSchema = signedMoneyDtoSchema;

/** 成本/均价 DTO：固定四位小数文本 */
export const costDtoSchema = (msg = '成本文本必须为四位小数字符串') =>
  canonicalDto(4, msg);
