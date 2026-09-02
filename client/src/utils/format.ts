/** 金额统一展示：两位小数 + 千分位（9.4 金额展示约定）；空值显示 — */
export function money(v: number | null | undefined): string {
  if (v == null) return '—';
  return `¥${v.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
