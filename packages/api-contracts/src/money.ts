import { z } from 'zod';

// ---------------------------------------------------------------------------
// 金额契约（唯一事实源）：常量 + 格式校验 + Zod Schema 三合一。
// - 输入（请求）：宽松 + 自动归一（如 12 → "12.00"），超精度/异常值透传由校验拒绝
// - 输出（响应）：严格 canonical（如 "12.00"），确保前端格式一致
// - 服务端计算用 Decimal，本模块只做纯字符串校验（零浮点）
// 与 server/src/common/utils/money.ts（计算内核）成对使用
//
// 统一导入面（2026-09-06 按域收拢）：文件末尾的 Money 命名空间对象；
// 旧具名导出全部保留为 @deprecated 过渡别名（同一实现），消费方迁移完成后移除。
// ---------------------------------------------------------------------------

/** @deprecated 改用 `Money.maxMoney2`。DB decimal(12,2) 上限（canonical 文本；server 侧 new Decimal 直接消费） */
export const MAX_MONEY_2 = '9999999999.99';
/** @deprecated 改用 `Money.maxMoney4`。DB decimal(12,4) 上限（成本/均价） */
export const MAX_MONEY_4 = '999999.9999';

// 金额文本位宽语义：2 = 金额/数量（decimal(12,2)）；4 = 成本/均价（decimal(12,4)）
export type MoneyScale = 2 | 4;

/** @deprecated 改用 `Money.minDiscountRate`。折扣率合法下限（百分比语义，免费 0 不合法） */
export const MIN_DISCOUNT_RATE = 0.01;
/** @deprecated 改用 `Money.maxDiscountRate`。折扣率合法上限（100 = 无折扣） */
export const MAX_DISCOUNT_RATE = 100;

// 金额格式白名单：可选负号 + 整数 + 1~maxScale 位小数；拒绝科学计数法、正号、空整数位、多余空格等
const MONEY_SHAPE_RES: Record<MoneyScale, RegExp> = {
  2: /^-?\d+(\.\d{1,2})?$/,
  4: /^-?\d+(\.\d{1,4})?$/,
};

// 标准金额格式：小数位必须恰好为 scale 位（如 "12.00"），拒绝 "-0.00" 等非标准形式
const MONEY_CANONICAL_RES: Record<MoneyScale, RegExp> = {
  2: /^-?\d+\.\d{2}$/,
  4: /^-?\d+\.\d{4}$/,
};

// 上限常量的整数部分位数（值域 = DB 位宽）：scale 2 → 10；scale 4 → 6
const MONEY_INT_DIGIT_LIMITS: Record<MoneyScale, number> = {
  2: MAX_MONEY_2.split('.')[0].length,
  4: MAX_MONEY_4.split('.')[0].length,
};

/** @deprecated 改用 `Money.isValidRange`。值域校验：整数部分位数 ≤ 上限位数 → 在范围内（如 10 位整数最大为 9999999999.99） */
export function isMoneyTextInRange(value: string, scale: MoneyScale): boolean {
  const intPart = value.replace(/^-/, '').split('.')[0].replace(/^0+/, '');
  return intPart.length <= MONEY_INT_DIGIT_LIMITS[scale];
}

/** @deprecated 改用 `Money.isValidShape`。格式校验：字符集 + 小数位上限；typeof 守卫防 RegExp 隐式转换 */
export function isMoneyTextShape(value: string, maxScale: MoneyScale): boolean {
  if (typeof value !== 'string') return false;
  return MONEY_SHAPE_RES[maxScale].test(value);
}

/** @deprecated 改用 `Money.isCanonical`。标准金额校验：固定小数位数、拒绝负零、且在值域范围内 */
export function isCanonicalMoneyText(value: string, scale: MoneyScale): boolean {
  if (typeof value !== 'string' || !MONEY_CANONICAL_RES[scale].test(value)) return false;
  if (value === `-0.${'0'.repeat(scale)}`) return false;
  return isMoneyTextInRange(value, scale);
}

/** 
 * number → 标准文本（补零到两位小数），如 12.3 → "12.30"、12 → "12.00"
 * 超精度/NaN/Infinity/科学计数法原样透传，由后续校验拒绝（不静默取整）
 * 字符串入参跳过本函数
 */
function normalizeMoneyInput(v: unknown): unknown {
  if (typeof v !== 'number') return v;
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(v));
  if (!m) return v;
  const sign = m[1] ?? '';
  const int = m[2] ?? '';
  const frac = m[3] ?? '';
  return `${sign}${int}.${frac.padEnd(2, '0')}`;
}

/** @deprecated 改用 `Money.schema.input`。非负金额（元，decimal(12,2)）：价格、金额、运费、收付金额等 */
export const moneySchema = (msg = '金额必须是最多两位小数的数字（不能为负）') =>
  z
    .preprocess(normalizeMoneyInput, z.string())
    .refine((v) => isMoneyTextShape(v, 2), msg)
    .refine((v) => !v.startsWith('-'), '金额不能为负')
    .refine((v) => isMoneyTextInRange(v, 2), '金额超出允许范围');

/** @deprecated 改用 `Money.schema.signed`。带符号金额：期初往来余额、盘点差异等（负 = 预付/多收/盘亏） */
export const signedMoneySchema = (msg = '金额必须是最多两位小数的数字') =>
  z
    .preprocess(normalizeMoneyInput, z.string())
    .refine((v) => isMoneyTextShape(v, 2), msg)
    .refine((v) => isMoneyTextInRange(v, 2), '金额超出允许范围');

/** @deprecated 改用 `Money.schema.quantity`。数量（decimal(12,2)，语义独立于金额：计量值会累加进库存）：口径与金额一致 */
export const quantitySchema = signedMoneySchema;

/** @deprecated 改用 `Money.schema.discountRate`。折扣率（number）：百分比 0.01~100，最多两位小数；
 *  范围常量与 server applyDiscountRate 共用事实源；不用 normalizeMoneyInput（z.number() 需保持 number 类型） */
export const discountRateSchema = () =>
  z
    .number()
    .min(MIN_DISCOUNT_RATE, '折扣率不合法')
    .max(MAX_DISCOUNT_RATE, '折扣率不合法')
    .refine((v) => /^\d+(\.\d{1,2})?$/.test(String(v)), '最多两位小数');

// ---------------------------------------------------------------------------
// 响应体 DTO 工厂（严格：只接受 canonical 固定位数文本，不归一）
// ---------------------------------------------------------------------------

/** canonical DTO 公共件：形态 + -0 拒绝 + 值域，规则全部来自 isCanonicalMoneyText */
function canonicalDto(scale: MoneyScale, msg: string) {
  return z.string().refine((v) => isCanonicalMoneyText(v, scale), msg);
}

/** @deprecated 改用 `Money.schema.dto`。非负金额 DTO：固定两位小数文本 */
export const moneyDtoSchema = (msg = '金额文本必须为两位小数字符串') =>
  canonicalDto(2, msg).refine((v) => !v.startsWith('-'), '金额不能为负');

/** @deprecated 改用 `Money.schema.signedDto`。带符号金额 DTO：固定两位小数文本 */
export const signedMoneyDtoSchema = (msg = '金额文本必须为两位小数字符串') =>
  canonicalDto(2, msg);

/** @deprecated 改用 `Money.schema.quantityDto`。数量 DTO：固定两位小数文本（可负：盘点差异等） */
export const quantityDtoSchema = signedMoneyDtoSchema;

/** @deprecated 改用 `Money.schema.cost`。成本/均价 DTO：固定四位小数文本 */
export const costDtoSchema = (msg = '成本文本必须为四位小数字符串') => canonicalDto(4, msg);

// ---------------------------------------------------------------------------
// 域命名空间入口（2026-09-06 按域收拢）：Money.* 为本模块统一导入面，
// 上方旧具名导出保留为 @deprecated 过渡别名（同一实现），消费方迁移完成后移除。
// 注意：本对象必须置于全部被引用常量之后（对象字面量取值受 TDZ 约束，不能上移）。
// ---------------------------------------------------------------------------

export const Money = {
  // —— 校验器（纯字符串谓词；schema refine 与 server dec() 形态预检同源）——
  isValidShape: isMoneyTextShape,
  isValidRange: isMoneyTextInRange,
  isCanonical: isCanonicalMoneyText,
  // —— 值域常量（canonical 文本 / number）——
  maxMoney2: MAX_MONEY_2,
  maxMoney4: MAX_MONEY_4,
  minDiscountRate: MIN_DISCOUNT_RATE,
  maxDiscountRate: MAX_DISCOUNT_RATE,
  // —— Schema 工厂（引用同一实现；quantity/quantityDto 直引 signed 版本保持同一性）——
  schema: {
    // 请求体输入：宽松 + number 自动归一
    input: moneySchema, // 非负金额（元）
    signed: signedMoneySchema, // 带符号金额（期初余额/盘点差异）
    quantity: signedMoneySchema, // 数量（口径同带符号金额，语义独立）
    discountRate: discountRateSchema, // 折扣率（number，0.01~100）
    // 响应体 DTO：严格 canonical 固定位数文本，不归一
    dto: moneyDtoSchema, // 非负金额
    signedDto: signedMoneyDtoSchema, // 带符号金额
    quantityDto: signedMoneyDtoSchema, // 数量（可负）
    cost: costDtoSchema, // 成本/均价（四位小数）
  },
} as const;

// eslint-disable-next-line @typescript-eslint/no-namespace -- const + namespace 声明合并：把域类型挂到 Money 上（Money.Scale），非旧式内联命名空间
export namespace Money {
  /** 金额文本位宽语义：2 = 金额/数量（decimal(12,2)）；4 = 成本/均价（decimal(12,4)）（别名 MoneyScale） */
  export type Scale = MoneyScale;
}
