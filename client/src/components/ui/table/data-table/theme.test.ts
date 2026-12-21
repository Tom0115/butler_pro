import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { lightTheme } from 'naive-ui';
import { naiveThemeOverrides } from '../../../../styles/adapters/naive/theme';
import { tableThemeVars } from './theme';

type ThemeVars = Record<string, string>;

interface ThemeWithSelf {
  self: (vars: ThemeVars) => ThemeVars;
}

test('theme 变量与 Naive 公共主题解析结果一致', () => {
  const common = {
    ...(lightTheme.common as unknown as ThemeVars),
    ...((naiveThemeOverrides.common ?? {}) as unknown as ThemeVars),
  };
  const dataTable = (lightTheme.DataTable as unknown as ThemeWithSelf).self(common);
  const scrollbar = (lightTheme.Scrollbar as unknown as ThemeWithSelf).self(common);

  const expected: Record<string, string> = {
    '--n-bezier': common.cubicBezierEaseInOut,
    '--n-font-size': dataTable.fontSizeMedium,
    '--n-line-height': dataTable.lineHeight,
    '--n-border-radius': dataTable.borderRadius,
    '--n-border-color': dataTable.borderColor,
    '--n-th-color': dataTable.thColor,
    '--n-th-color-hover': dataTable.thColorHover,
    '--n-th-color-sorting': dataTable.thColorSorting,
    '--n-th-padding': dataTable.thPaddingMedium,
    '--n-th-text-color': dataTable.thTextColor,
    '--n-th-font-weight': dataTable.thFontWeight,
    '--n-th-icon-color': dataTable.thIconColor,
    '--n-th-icon-color-active': dataTable.thIconColorActive,
    '--n-th-button-color-hover': dataTable.thButtonColorHover,
    '--n-td-color': dataTable.tdColor,
    '--n-td-color-hover': dataTable.tdColorHover,
    '--n-td-color-sorting': dataTable.tdColorSorting,
    '--n-td-color-striped': dataTable.tdColorStriped,
    '--n-td-padding': dataTable.tdPaddingMedium,
    '--n-td-text-color': dataTable.tdTextColor,
    '--n-box-shadow-before': dataTable.boxShadowBefore,
    '--n-box-shadow-after': dataTable.boxShadowAfter,
    '--n-loading-color': dataTable.loadingColor,
    '--n-loading-size': dataTable.loadingSize,
    '--n-opacity-loading': dataTable.opacityLoading,
    '--n-empty-padding': dataTable.emptyPadding,
    '--n-resizable-container-size': dataTable.resizableContainerSize,
    '--n-resizable-size': dataTable.resizableSize,
    '--n-scrollbar-width': scrollbar.width,
    '--n-scrollbar-height': scrollbar.height,
    '--n-scrollbar-border-radius': scrollbar.borderRadius,
    '--n-scrollbar-color': scrollbar.color,
    '--n-scrollbar-color-hover': scrollbar.colorHover,
    '--n-scrollbar-rail-color': scrollbar.railColor,
    '--pt-scroll-h-top-inset': 'auto',
    '--pt-scroll-h-right-inset': '2px',
    '--pt-scroll-h-bottom-inset': '4px',
    '--pt-scroll-h-left-inset': '2px',
    '--pt-scroll-v-top-inset': '2px',
    '--pt-scroll-v-right-inset': '4px',
    '--pt-scroll-v-bottom-inset': '2px',
    '--pt-scroll-v-left-inset': 'auto',
  };
  for (const [key, value] of Object.entries(expected)) {
    assert.equal(tableThemeVars[key], value, key);
  }
});

test('data-table.css 不散写颜色值', () => {
  const css = readFileSync(join(import.meta.dirname, 'data-table.css'), 'utf8');
  assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(css), false);
  assert.equal(/\b(?:rgb|rgba|hsl|hsla|oklch)\(/.test(css), false);
});

test('data-table.css 裁剪收口在 .pt-cell-inner，不裁掉固定列边缘阴影', () => {
  const css = readFileSync(join(import.meta.dirname, 'data-table.css'), 'utf8');
  const tdBlock = /\n\.pt-table td\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
  const innerBlock = /\n\.pt-cell-inner\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
  assert.equal(/overflow\s*:\s*hidden/.test(tdBlock), false);
  assert.equal(/overflow\s*:\s*hidden/.test(innerBlock), true);
  assert.equal(/box-sizing\s*:\s*border-box/.test(innerBlock), true);
});
