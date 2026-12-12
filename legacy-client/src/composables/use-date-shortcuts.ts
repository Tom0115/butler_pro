import dayjs from 'dayjs';

// 列表日期快捷窗（2026-10-06 销售列表定稿；2026-10-09 随退货列表同形态接入抽为共用）：
// 快捷下拉 ↔ 日期选择器双向联动——两个控件都只写 dateRange，快捷选中态由区间反推
// （matchShortcut），单数据源零回环：选快捷项立即切对应窗口（滚动窗终点恒为今天——
// 未来无数据；上月固定闭窗）；手改/清空日期快捷项自动脱选回"自定义区间"。
// 选项集按本店节奏定制（日结=天、对账=月、资金安排=滚动周）——不设本周/自定义/季度：
// 周概念是办公室节奏、选择器本身就是自定义、季度频率不值占位
export type DateShortcut = 'today' | 'yesterday' | 'last7' | 'thisMonth' | 'lastMonth' | 'all';

const DATE_F = 'YYYY-MM-DD';

export const DATE_SHORTCUT_OPTIONS: Array<{ label: string; value: DateShortcut }> = [
  { label: '今天', value: 'today' },
  { label: '昨天', value: 'yesterday' },
  { label: '近 7 天', value: 'last7' },
  { label: '本月', value: 'thisMonth' },
  { label: '上月', value: 'lastMonth' },
  { label: '全部', value: 'all' },
];

/** 快捷项 → 日期区间（all = null 清空窗口，跨月查旧单） */
export function rangeOfShortcut(s: DateShortcut): [string, string] | null {
  const today = dayjs();
  if (s === 'today') return [today.format(DATE_F), today.format(DATE_F)];
  if (s === 'yesterday') {
    const y = today.add(-1, 'day');
    return [y.format(DATE_F), y.format(DATE_F)];
  }
  if (s === 'last7') return [today.add(-6, 'day').format(DATE_F), today.format(DATE_F)];
  if (s === 'thisMonth') return [today.format('YYYY-MM-01'), today.format(DATE_F)];
  if (s === 'lastMonth') {
    const m = today.add(-1, 'month');
    return [m.format('YYYY-MM-01'), m.endOf('month').format(DATE_F)];
  }
  return null;
}

/** 区间 → 快捷选中态（null = all；匹配不上 = null 自定义区间） */
export function matchShortcutOf(r: [string, string] | null): DateShortcut | null {
  if (r == null) return 'all';
  for (const s of DATE_SHORTCUT_OPTIONS) {
    if (s.value === 'all') continue;
    const p = rangeOfShortcut(s.value);
    if (p != null && p[0] === r[0] && p[1] === r[1]) return s.value;
  }
  return null;
}

/** 日期窗页面状态（dateRange 唯一数据源 + 快捷选中态反推）；即改即查钩子由页面自接 */
export function useDateWindow(initial: DateShortcut = 'thisMonth') {
  const dateRange = ref<[string, string] | null>(rangeOfShortcut(initial));
  const shortcut = ref<DateShortcut | null>(initial);
  function onShortcut(v: DateShortcut) {
    shortcut.value = v;
    dateRange.value = rangeOfShortcut(v);
  }
  function onDateRange(v: [string, string] | null) {
    dateRange.value = v;
    shortcut.value = matchShortcutOf(v);
  }
  /** 回初始窗口（列表"清空"用：日期回默认档而非清空——默认视图态语义） */
  function reset() {
    shortcut.value = initial;
    dateRange.value = rangeOfShortcut(initial);
  }
  return { dateRange, shortcut, onShortcut, onDateRange, reset };
}
