import Decimal from 'decimal.js';

/** 金额统一展示：两位小数 + 千分位（9.4 金额展示约定）；空值显示 —。
 *  输入接受 canonical 文本（wire 格式）与 number（图表等场景），经 Decimal 格式化不走浮点。 */
export function money(v: string | number | null | undefined): string {
  if (v == null || v === '') return '—';
  let d: Decimal;
  try {
    d = new Decimal(typeof v === 'number' ? v.toString() : v);
  } catch {
    return '—';
  }
  const fixed = d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
  const [int, frac = ''] = fixed.split('.');
  const withSep = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `¥${withSep}.${frac}`;
}
