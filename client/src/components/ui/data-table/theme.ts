// import { useThemeVars } from 'naive-ui';
import { themeQuartz } from 'ag-grid-community';
import type { Theme } from 'ag-grid-community';

/** hex → rgba 字符串（选中行底色用主色低透明度） */
// function withAlpha(hex: string, alpha: number): string {
//   if (!hex.startsWith('#') || hex.length < 7) return hex;
//   const r = parseInt(hex.slice(1, 3), 16);
//   const g = parseInt(hex.slice(3, 5), 16);
//   const b = parseInt(hex.slice(5, 7), 16);
//   return `rgba(${r}, ${g}, ${b}, ${alpha})`;
// }

/**
 * naive-ui 主题变量 → AG Grid 主题（v36 Theming API，无需引入 legacy CSS）。
 * 颜色/边框/字号/圆角全部取 naive 主题变量：App 层 NConfigProvider 换主题时表格自动跟随。
 * 依赖取变量的具体字段而非对象引用，避免无关渲染导致主题对象反复重建。
 */
export function useDataTableTheme(): ComputedRef<Theme> {
  // const vars = useThemeVars();

  return computed(() =>
    themeQuartz.withParams({
      wrapperBorder: true, // 去掉整个表格的外边框
      // headerRowBorder: false, // 去掉表头的行边框
      // rowBorder: true, // 去掉数据行的行边框
      // columnBorder: false, // 去掉数据列的列边框
      // headerColumnBorder: false, // 去掉表头列的列边框
      // fontFamily: vars.value.fontFamily,
      // fontSize: parseInt(vars.value.fontSizeMedium, 10) || 14,
      // textColor: vars.value.textColor1,
      // accentColor: vars.value.primaryColor,
      // backgroundColor: vars.value.cardColor,
      // chromeBackgroundColor: vars.value.cardColor,
      // // 表头：灰底 + 加粗，同原 antd Table 口径
      // headerBackgroundColor: vars.value.tableHeaderColor,
      // headerTextColor: vars.value.textColor1,
      // headerFontWeight: 600,
      // // 边框：同 antd 表格——无纵向分隔线，仅行底部分隔线；外壳无边框
      // borderColor: vars.value.dividerColor,
      // headerColumnBorder: false,
      // columnBorder: false,
      // rowBorder: { style: 'solid', width: 1, color: vars.value.dividerColor },
      // // borderRadius: 3,
      // // 行高与内边距对齐 antd Table 默认密度（单元格水平 padding 16px）
      // rowHeight: 40,
      // headerHeight: 54,
      // cellHorizontalPadding: 16,
      // // 交互反馈：悬停浅灰、选中主色底；无斑马纹
      // rowHoverColor: vars.value.tableColorHover,
      // selectedRowBackgroundColor: withAlpha(vars.value.primaryColor, 0.1),
      // oddRowBackgroundColor: vars.value.cardColor,
    }),
  );
}
