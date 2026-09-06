import { useMemo } from 'react';
import { theme as antdTheme } from 'antd';
import { themeQuartz } from 'ag-grid-community';
import type { Theme } from 'ag-grid-community';

/**
 * antd 设计 token → AG Grid 主题（v36 Theming API，无需引入 legacy CSS）。
 * 颜色/边框/字号/圆角全部取 antd token：全局 ConfigProvider 换主题时表格自动跟随。
 * 依赖取 token 的具体字段而非对象引用，避免无关渲染导致主题对象反复重建。
 */
export function useAgTableTheme(): Theme {
  const { token } = antdTheme.useToken();
  const {
    colorPrimary,
    colorText,
    colorBgContainer,
    colorFillAlter,
    colorFillQuaternary,
    colorPrimaryBg,
    colorBorderSecondary,
    fontFamily,
    fontSize,
    borderRadiusLG,
  } = token;

  return useMemo(
    () =>
      themeQuartz.withParams({
        fontFamily,
        fontSize,
        textColor: colorText,
        accentColor: colorPrimary,
        backgroundColor: colorBgContainer,
        chromeBackgroundColor: colorBgContainer,
        // 表头：灰底 + 加粗，同 antd Table
        headerBackgroundColor: colorFillAlter,
        headerTextColor: colorText,
        headerFontWeight: 600,
        // 边框：antd 表格无纵向分隔线，仅行底部分隔线；外壳无边框
        borderColor: colorBorderSecondary,
        headerColumnBorder: false,
        columnBorder: false,
        rowBorder: { style: 'solid', width: 1, color: colorBorderSecondary },
        wrapperBorder: false,
        borderRadius: borderRadiusLG,
        // 行高与内边距对齐 antd Table 默认密度（单元格水平 padding 16px）
        rowHeight: 54,
        headerHeight: 54,
        cellHorizontalPadding: 16,
        // 交互反馈：悬停浅灰、选中主色底；无斑马纹
        rowHoverColor: colorFillQuaternary,
        selectedRowBackgroundColor: colorPrimaryBg,
        oddRowBackgroundColor: colorBgContainer,
      }),
    [
      colorPrimary,
      colorText,
      colorBgContainer,
      colorFillAlter,
      colorFillQuaternary,
      colorPrimaryBg,
      colorBorderSecondary,
      fontFamily,
      fontSize,
      borderRadiusLG,
    ],
  );
}
