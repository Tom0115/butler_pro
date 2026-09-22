import Decimal from 'decimal.js';

// 千分位分组（不带货币符号）：EntryTable 浏览态等"纯数字文本"展示用。
// 编辑态保持裸值不分组（输入中实时分组需要光标管理，复杂度与收益不成比例）；
// 非数字文本原样返回，小于 1000 的值天然无变化
export function groupDigits(text: string): string {
  if (!text) return '';
  const parts = String(text).split('.');
  const grouped = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return parts.length > 1 ? `${grouped}.${parts[1]}` : grouped;
}

/** 金额统一展示：两位小数 + 千分位（frontend.md 金额展示约定）；空值显示 —。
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
