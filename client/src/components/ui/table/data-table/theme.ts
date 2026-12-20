import { lightTheme } from 'naive-ui';
import { naiveThemeOverrides } from '../../../../styles/adapters/naive/theme';

type ThemeVars = Record<string, string>;

interface ThemeWithSelf {
  self: (vars: ThemeVars) => ThemeVars;
}

function parseInset(value: string | undefined): [string, string, string, string] {
  const parts = (value ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return ['0', '0', '0', '0'];
  if (parts.length === 1) return [parts[0]!, parts[0]!, parts[0]!, parts[0]!];
  if (parts.length === 2) return [parts[0]!, parts[1]!, parts[0]!, parts[1]!];
  if (parts.length === 3) return [parts[0]!, parts[1]!, parts[2]!, parts[1]!];
  return [parts[0]!, parts[1]!, parts[2]!, parts[3]!];
}

const commonVars: ThemeVars = {
  ...(lightTheme.common as unknown as ThemeVars),
  ...((naiveThemeOverrides.common ?? {}) as unknown as ThemeVars),
};

const overrides = naiveThemeOverrides as unknown as Record<string, unknown>;

function componentOverrides(name: string): ThemeVars {
  const value = overrides[name];
  if (!value || typeof value !== 'object') return {};
  return value as ThemeVars;
}

const dataTableVars: ThemeVars = {
  ...(lightTheme.DataTable as unknown as ThemeWithSelf).self(commonVars),
  ...componentOverrides('DataTable'),
};

const scrollbarVars: ThemeVars = {
  ...(lightTheme.Scrollbar as unknown as ThemeWithSelf).self(commonVars),
  ...componentOverrides('Scrollbar'),
};

const horizontalInsets = parseInset(scrollbarVars.railInsetHorizontalBottom);
const verticalInsets = parseInset(scrollbarVars.railInsetVerticalRight);

export const tableThemeVars: ThemeVars = {
  '--n-bezier': commonVars.cubicBezierEaseInOut,
  '--n-font-size': dataTableVars.fontSizeMedium,
  '--n-line-height': dataTableVars.lineHeight,
  '--n-border-radius': dataTableVars.borderRadius,
  '--n-border-color': dataTableVars.borderColor,
  '--n-th-color': dataTableVars.thColor,
  '--n-th-color-hover': dataTableVars.thColorHover,
  '--n-th-color-sorting': dataTableVars.thColorSorting,
  '--n-th-padding': dataTableVars.thPaddingMedium,
  '--n-th-text-color': dataTableVars.thTextColor,
  '--n-th-font-weight': dataTableVars.thFontWeight,
  '--n-th-icon-color': dataTableVars.thIconColor,
  '--n-th-icon-color-active': dataTableVars.thIconColorActive,
  '--n-th-button-color-hover': dataTableVars.thButtonColorHover,
  '--n-td-color': dataTableVars.tdColor,
  '--n-td-color-hover': dataTableVars.tdColorHover,
  '--n-td-color-sorting': dataTableVars.tdColorSorting,
  '--n-td-color-striped': dataTableVars.tdColorStriped,
  '--n-td-padding': dataTableVars.tdPaddingMedium,
  '--n-td-text-color': dataTableVars.tdTextColor,
  '--n-box-shadow-before': dataTableVars.boxShadowBefore,
  '--n-box-shadow-after': dataTableVars.boxShadowAfter,
  '--n-loading-color': dataTableVars.loadingColor,
  '--n-loading-size': dataTableVars.loadingSize,
  '--n-opacity-loading': dataTableVars.opacityLoading,
  '--n-empty-padding': dataTableVars.emptyPadding,
  '--n-resizable-container-size': dataTableVars.resizableContainerSize,
  '--n-resizable-size': dataTableVars.resizableSize,
  '--n-scrollbar-width': scrollbarVars.width,
  '--n-scrollbar-height': scrollbarVars.height,
  '--n-scrollbar-border-radius': scrollbarVars.borderRadius,
  '--n-scrollbar-color': scrollbarVars.color,
  '--n-scrollbar-color-hover': scrollbarVars.colorHover,
  '--n-scrollbar-rail-color': scrollbarVars.railColor,
  '--pt-scroll-h-top-inset': horizontalInsets[0],
  '--pt-scroll-h-right-inset': horizontalInsets[1],
  '--pt-scroll-h-bottom-inset': horizontalInsets[2],
  '--pt-scroll-h-left-inset': horizontalInsets[3],
  '--pt-scroll-v-top-inset': verticalInsets[0],
  '--pt-scroll-v-right-inset': verticalInsets[1],
  '--pt-scroll-v-bottom-inset': verticalInsets[2],
  '--pt-scroll-v-left-inset': verticalInsets[3],
};
