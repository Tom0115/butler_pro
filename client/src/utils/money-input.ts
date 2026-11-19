import { moneyKernelCompat } from '@butler/api-contracts';

const { MoneyDecimal } = moneyKernelCompat;
import type { Decimal } from 'decimal.js';

// ---------------------------------------------------------------------------
// 金额输入规则层（框架无关纯函数；2026-09-21 自 components/ui/money-input/rules.ts 归位 utils——
// EntryTable 深路径引用组件私有文件违反桶边界，规则属金额域子能力，与 capital/format/money 同级）。
// MoneyInput 表单格与 EntryTable decimal 列共用同一套净化与归一。
// - 输入净化：把任意输入（粘贴 / IME 提交）收敛为可停留的打字中间态
// - 失焦归一：half-up 舍入 → min/max 钳制 → 固定位数文本，解析不了归空串、绝不抛异常
// 口径唯一来源 = @butler/api-contracts（共享 Decimal 实例，half-up + precision 50）。
// 验证走 GUI 回归（净化/吞键/归一链路，/dev/pro-table 与表单页走查）。
// ---------------------------------------------------------------------------

// canonical 边界文本白名单：可选负号 + 整数 + 可选小数（至少一位数字，'.5'/'5.' 不算 canonical）。
// parseBound 专用，边界语法变更只改这里
const CANONICAL_BOUND_PATTERN = /^-?\d+(\.\d+)?$/;

// 输入净化：全角数字/．/－转半角，剥离千分位逗号、空格、字母等一切杂字符，
// 小数点只保留第一个，负号只保留首个且必须在首位（逐字符收敛、不解释语义：
// '1e3' → '13'，宁可见到净化结果也不静默吞掉导致 DOM 与状态失同步）。
// 输出保证为 ^-?\d*(\.\d*)?$ 形态的打字中间态（数字/单个小数点/可选负号，可能为空串；
// ''/'-'/'.'/'-.' 等"未完成输入"合法停留，失焦时归一见 normalizeMoneyBlurValue）。
export function sanitizeMoneyInput(input: string): string {
  let s = input.replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
  s = s.replaceAll('．', '.').replaceAll('－', '-');
  s = s.replace(/[^0-9.-]/g, '');
  const dot = s.indexOf('.');
  if (dot !== -1) s = s.slice(0, dot + 1) + s.slice(dot + 1).replace(/\./g, '');
  const neg = s.startsWith('-');
  s = s.replace(/-/g, '');
  return (neg ? '-' : '') + s;
}

export interface MoneyBlurOptions {
  precision: number;
  min?: string;
  max?: string;
  // 最简出口：整数值不带小数位、非整数去掉多余尾零（数量/折扣率等计量语义——
  // 5 → 5、2.5 → 2.5、2.555 → 2.56、20.00 → 20）；缺省 false = canonical 固定位（金额语义，12.5 → 12.50）
  minimalDecimal?: boolean;
}

// 失焦归一：half-up 舍入到 precision 位 → 钳制 [min, max] → 出口格式。
// - 先舍入后钳制，且边界先舍入到 precision 位：四舍五入的结果永不越过 max
// - 无数字的中间态（'-'、'.'、'-.' 等）归一为空串；'-0.001' 归一为 '0.00'/'0'
//   （decimal.js 对 -0 自动归一，已实测钉死；后端 moneySchema 拒绝负号前缀）
// - 非法 min/max 忽略钳制，不抛异常
// 返回 null = 值无需变化（调用方不 emit，避免多余更新）
export function normalizeMoneyBlurValue(raw: string, opts: MoneyBlurOptions): string | null {
  if (raw === '') return null;
  const s = sanitizeMoneyInput(raw);
  if (!/\d/.test(s)) return '';
  const precision = Number.isInteger(opts.precision) && opts.precision >= 0 ? opts.precision : 2;
  const v = new MoneyDecimal(s).toDecimalPlaces(precision, MoneyDecimal.ROUND_HALF_UP);
  const minD = parseBound(opts.min, precision);
  const maxD = parseBound(opts.max, precision);
  const clamped = minD && v.lt(minD) ? minD : maxD && v.gt(maxD) ? maxD : v;
  const fixed = clamped.toFixed(precision);
  // 最简出口：仅在含小数点的文本上剥尾零与小数点（'10' 这类整数文本不受影响），值不变
  const text =
    opts.minimalDecimal && fixed.includes('.') ? fixed.replace(/0+$/, '').replace(/\.$/, '') : fixed;
  return text === raw ? null : text;
}

// 钳制边界解析：canonical 金额文本 → 已舍入到 precision 位的 Decimal；非法返回 null（忽略）
function parseBound(bound: string | undefined, precision: number): Decimal | null {
  if (bound == null || !CANONICAL_BOUND_PATTERN.test(bound)) return null;
  return new MoneyDecimal(bound).toDecimalPlaces(precision, MoneyDecimal.ROUND_HALF_UP);
}

