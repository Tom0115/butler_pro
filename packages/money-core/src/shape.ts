import { MAX_MONEY_2, MAX_MONEY_4, type MoneyScale } from './constants.js';

// ---------------------------------------------------------------------------
// 金额文本形态校验（纯字符串规则，零 Decimal 依赖）。
// zod schema refine（契约层）与 server dec() 形态预检（engine）共用的唯一实现，
// 改这里必须同时核对契约 schema 与计算内核两侧行为。
// ---------------------------------------------------------------------------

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

// 值域校验：整数部分位数 ≤ 上限位数 → 在范围内（如 10 位整数最大为 9999999999.99）
export function isMoneyTextInRange(value: string, scale: MoneyScale): boolean {
  const intPart = value.replace(/^-/, '').split('.')[0].replace(/^0+/, '');
  return intPart.length <= MONEY_INT_DIGIT_LIMITS[scale];
}

// 格式校验：字符集 + 小数位上限；typeof 守卫防 RegExp 隐式转换
export function isMoneyTextShape(value: string, maxScale: MoneyScale): boolean {
  if (typeof value !== 'string') return false;
  return MONEY_SHAPE_RES[maxScale].test(value);
}

// 标准金额校验：固定小数位数、拒绝负零、且在值域范围内
export function isCanonicalMoneyText(value: string, scale: MoneyScale): boolean {
  if (typeof value !== 'string' || !MONEY_CANONICAL_RES[scale].test(value)) return false;
  if (value === `-0.${'0'.repeat(scale)}`) return false;
  return isMoneyTextInRange(value, scale);
}
