import { z } from 'zod';

// ---------------------------------------------------------------------------
// 金额/数量字符串 schema 唯一工厂（9.10 钱相关设计；铁律 4：跨端常量唯一来源）
//
// wire 形态：十进制文本（元）——"12.34"、"6"、"0.05"；最多 2 位小数；负数仅限带符号场景。
// 服务端内部运算走 Decimal（server money.ts，strict string 模式：number 禁入金额域）；
// 比率（折扣率）保持 number；FIFO 核销保持整数分（内部实现，不经 wire）。
//
// 本模块全程无浮点：金额/数量的形态与值域校验一律纯字符串判断（正则 + 位数规则）；
// number 入参的唯一触点 normalizeMoneyInput 也只做 String(v) 文本形态归一，
// 不做任何算术（零浮点运算）。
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

/** 上限常量的整数部分位数：decimal(12,2) → 10；decimal(12,4) → 6 */
const LIMIT_INT_DIGITS_2 = MAX_MONEY_2.split('.')[0].length;
const LIMIT_INT_DIGITS_4 = MAX_MONEY_4.split('.')[0].length;

/** 输入文本形态白名单：可选负号 + 整数 + 可选 1~2 位小数（拒绝 "1e3"/"+5"/".5"/"5."/空白） */
const MONEY_TEXT_RE = /^-?\d+(\.\d{1,2})?$/;

/** number 入参的文本形态白名单（归一垫底用）：可选负号 + 整数 + 可选 1~2 位小数 */
const NUMBER_TEXT_RE = /^(-?)(\d+)(?:\.(\d{1,2}))?$/;

/** 响应 canonical 形态：固定两位小数（"12.00"，拒绝 "12"/"12.0"/"-0.00"） */
const MONEY_CANONICAL_RE = /^-?\d+\.\d{2}$/;
/** 响应 canonical 成本形态：固定四位小数（"1.2345"） */
const COST_CANONICAL_RE = /^-?\d+\.\d{4}$/;

/** 折扣率文本形态（≤2 位小数；负号与越界由 z.number().min/.max 拒绝，此处只看小数位） */
const RATE_TEXT_RE = /^\d+(\.\d{1,2})?$/;

/**
 * 值域护栏（纯字符串，零浮点）：正则已保证形态为 [可选负号][整数][.≤2位小数]，
 * 因此 |v| ≤ 上限 ⟺ 去前导零后整数部分位数 ≤ 上限整数位数——
 * 10 位整数部分的最大可能值就是 9999999999.99 = 上限本身，11 位必 ≥ 10000000000 超限。
 */
function withinLimit(v: string, limitIntDigits: number): boolean {
  const intPart = v.replace(/^-/, '').split('.')[0].replace(/^0+/, '');
  return intPart.length <= limitIntDigits;
}

/**
 * number/text 双向归一（number 入参的唯一触点，零浮点运算）：
 * number 经 String() 得到其最短十进制表示（= 用户输入的十进制语义，
 * "12.3"、"12"、"0.05"；NaN/Infinity/指数形态如 "1e+21" 不匹配白名单），
 * 形态合法则补零对齐固定两位（"12.3"→"12.30"、"12"→"12.00"）；
 * 超精度（4.805 → "4.805" 三位小数）不匹配 → 原样透传交由校验拒绝，绝不静默取整。
 * 字符串入参不经本函数，与 number 归一后的文本走完全相同的校验规则。
 */
function normalizeMoneyInput(v: unknown): unknown {
  if (typeof v !== 'number') return v;
  const m = NUMBER_TEXT_RE.exec(String(v));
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
    .preprocess(normalizeMoneyInput, z.string().regex(MONEY_TEXT_RE, msg))
    .refine((v) => !v.startsWith('-'), '金额不能为负')
    .refine((v) => withinLimit(v, LIMIT_INT_DIGITS_2), '金额超出允许范围');

/** 带符号金额：期初往来余额、盘点差异等（负 = 预付/多收/盘亏） */
export const signedMoneySchema = (msg = '金额必须是最多两位小数的数字') =>
  z
    .preprocess(normalizeMoneyInput, z.string().regex(MONEY_TEXT_RE, msg))
    .refine((v) => withinLimit(v, LIMIT_INT_DIGITS_2), '金额超出允许范围');

/** 数量（decimal(12,2)，语义独立于金额：计量值会累加进库存）：口径与金额一致 */
export const quantitySchema = signedMoneySchema;

/** 折扣率（比率是计算参数非计量值，保持 number）：百分比语义，0.01–100，最多两位小数。
 *  小数位判断用 String(v) 纯文本规则（零浮点）；NaN/Infinity 由 z.number() 直接拒绝。
 *  注意不能用 normalizeMoneyInput——它会把合法 number 归一成文本，z.number() 必然拒绝。 */
export const discountRateSchema = () =>
  z
    .number()
    .min(0.01, '折扣率不合法')
    .max(100, '折扣率不合法')
    .refine((v) => RATE_TEXT_RE.test(String(v)), '最多两位小数');

// ---------------------------------------------------------------------------
// 响应体 DTO 工厂（严格：只接受 canonical 固定位数文本，不归一）
// 服务端序列化唯一出口见 server money.ts 的 moneyText/qtyText/costText。
// ---------------------------------------------------------------------------

/** canonical 文本公共件：形态 + -0 拒绝 + 值域（纯字符串），小数位数由正则锁死 */
function canonicalText(re: RegExp, zeroText: string, limitIntDigits: number, msg: string) {
  return z
    .string()
    .regex(re, msg)
    .refine((v) => v !== zeroText, msg)
    .refine((v) => withinLimit(v, limitIntDigits), '金额超出允许范围');
}

/** 非负金额 DTO：固定两位小数文本 */
export const moneyDtoSchema = (msg = '金额文本必须为两位小数字符串') =>
  canonicalText(MONEY_CANONICAL_RE, '-0.00', LIMIT_INT_DIGITS_2, msg).refine(
    (v) => !v.startsWith('-'),
    '金额不能为负',
  );

/** 带符号金额 DTO：固定两位小数文本 */
export const signedMoneyDtoSchema = (msg = '金额文本必须为两位小数字符串') =>
  canonicalText(MONEY_CANONICAL_RE, '-0.00', LIMIT_INT_DIGITS_2, msg);

/** 数量 DTO：固定两位小数文本（可负：盘点差异等） */
export const quantityDtoSchema = signedMoneyDtoSchema;

/** 成本/均价 DTO：固定四位小数文本 */
export const costDtoSchema = (msg = '成本文本必须为四位小数字符串') =>
  canonicalText(COST_CANONICAL_RE, '-0.0000', LIMIT_INT_DIGITS_4, msg);
