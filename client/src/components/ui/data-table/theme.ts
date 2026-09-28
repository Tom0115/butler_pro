import { themeQuartz } from 'ag-grid-community';
import type { Theme } from 'ag-grid-community';

/**
 * AG Grid 主题（v36 Theming API）→ 全局表格 token（index.css @theme --tbl-*）。
 * 2026-09-28 重建：此前桥被剥空跑 quartz 默认皮肤（与 EntryTable/doc-table 割裂的根源），
 * 现按统一样式源对齐——表头底/边框/字号/悬停与另两物种同值。
 * 取值经 getComputedStyle 读 :root 变量（token 静态：本应用无运行时换肤，非响应式可接受）。
 * 物种级差异（有意保留）：数据网格无竖向列线（行底弱线 + 外框强线的通透列表形态，录入
 * 网格/单据表有竖线）；行高/格距走密度档（small 38 / 默认 quartz / middle 46），不强制
 * --tbl-row-h 34（那是录入/单据物种的行高）。
 */
function tblTok(name: string, fallback: string): string {
  if (typeof document === 'undefined') return fallback;
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

export function useDataTableTheme(): ComputedRef<Theme> {
  return computed(() =>
    themeQuartz.withParams({
      wrapperBorder: true,
      accentColor: tblTok('--color-primary', '#1677ff'),
      // 字号统一 14（quartz 默认 13.5）
      fontSize: parseInt(tblTok('--tbl-font-size', '14px'), 10) || 14,
      // 表头：灰底 + 500 字重（与 doc-table th / EntryTable th 同口径）
      headerBackgroundColor: tblTok('--tbl-header-bg', '#fafafa'),
      headerFontWeight: '500',
      // 边框族：强线（外框/表头下缘），数据行底线显式用弱线
      borderColor: tblTok('--tbl-border', '#e8e8e8'),
      rowBorder: { style: 'solid', width: 1, color: tblTok('--tbl-border-weak', '#efefef') },
      columnBorder: false,
      headerColumnBorder: false,
      rowHoverColor: tblTok('--tbl-row-hover', '#f5f5f5'),
    }),
  );
}
