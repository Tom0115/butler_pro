import assert from 'node:assert/strict';
import test from 'node:test';
import { themeVarGroups, UNCLASSIFIED_GROUP_TITLE } from './registry.ts';
import { fontSize, lineHeight, radius, semantic, shadow, table } from './semantic.ts';

const vars = themeVarGroups.flatMap((group) => group.vars);

test('registry 推导：颜色键生成 kebab var，文字色与画布 util 取裸名', () => {
  assert.equal(vars.find((v) => v.name === '--bp-text-strong')?.util, '--color-strong');
  assert.equal(vars.find((v) => v.name === '--bp-bg-canvas')?.util, '--color-canvas');
  assert.equal(vars.find((v) => v.name === '--bp-primary-hover')?.util, undefined);
  assert.equal(
    vars.find((v) => v.name === '--bp-surface-shade-strong')?.util,
    '--color-surface-shade-strong',
  );
});

test('registry 推导：字号 2xl/3xl 与行高、表格密度保持既有变量名', () => {
  assert.equal(vars.find((v) => v.name === '--bp-text-2xl')?.value, fontSize.xxl);
  assert.equal(vars.find((v) => v.name === '--bp-text-2xl')?.util, '--text-2xl');
  assert.equal(vars.find((v) => v.name === '--bp-text-3xl')?.value, fontSize.xxxl);
  assert.equal(vars.find((v) => v.name === '--bp-text-2xl-lh')?.value, lineHeight.xxl);
  assert.equal(vars.find((v) => v.name === '--bp-text-2xl-lh')?.util, '--text-2xl--line-height');
  assert.equal(vars.find((v) => v.name === '--bp-text-3xl-lh')?.value, lineHeight.xxxl);
  assert.equal(vars.find((v) => v.name === '--bp-text-3xl-lh')?.util, '--text-3xl--line-height');
  assert.equal(vars.find((v) => v.name === '--tbl-row-h')?.value, table.rowHeight);
  assert.equal(vars.find((v) => v.name === '--tbl-row-h-compact')?.value, table.rowHeightCompact);
  assert.equal(vars.find((v) => v.name === '--tbl-row-h-relaxed')?.value, table.rowHeightRelaxed);
  assert.equal(vars.find((v) => v.name === '--tbl-header-h')?.value, table.headerHeight);
  assert.equal(vars.find((v) => v.name === '--tbl-cell-pad-x')?.value, table.cellPadX);
  assert.equal(vars.find((v) => v.name === '--tbl-cell-pad-x-compact')?.value, table.cellPadXCompact);
  assert.equal(vars.find((v) => v.name === '--tbl-cell-pad-x-relaxed')?.value, table.cellPadXRelaxed);
  assert.equal(vars.find((v) => v.name === '--tbl-font-size')?.value, table.fontSize);
  assert.equal(vars.find((v) => v.name === '--tbl-line-height')?.value, table.lineHeight);
});

test('刻度定稿：字号/行高/圆角/阴影/表格密度', () => {
  assert.deepEqual(fontSize, {
    xs: '12px',
    sm: '13px',
    base: '14px',
    lg: '16px',
    xl: '20px',
    xxl: '28px',
    xxxl: '28px',
  });
  assert.deepEqual(lineHeight, {
    xs: '16px',
    sm: '20px',
    base: '22px',
    lg: '24px',
    xl: '28px',
    xxl: '36px',
    xxxl: '36px',
  });
  assert.deepEqual(radius, {
    xs: '4px',
    md: '8px',
    lg: '12px',
    xl: '16px',
    innerXl: '15px',
  });
  assert.deepEqual(shadow, {
    xs: '0 1px 2px rgb(14 18 23 / 0.04), 0 1px 3px rgb(14 18 23 / 0.06)',
    sm: '0 2px 4px -1px rgb(14 18 23 / 0.05), 0 4px 12px -2px rgb(14 18 23 / 0.08)',
    md: '0 8px 24px -6px rgb(14 18 23 / 0.12), 0 2px 6px -2px rgb(14 18 23 / 0.06)',
    overlay: '0 24px 64px -16px rgb(14 18 23 / 0.24)',
  });
  assert.equal(Number.parseInt(radius.innerXl, 10), Number.parseInt(radius.xl, 10) - 1);
  assert.deepEqual(table, {
    rowHeight: '44px',
    rowHeightCompact: '36px',
    rowHeightRelaxed: '52px',
    cellPadX: '12px',
    cellPadXCompact: '8px',
    cellPadXRelaxed: '16px',
    headerHeight: '36px',
    fontSize: '14px',
    lineHeight: '20px',
  });
});

test('registry 覆盖：semantic 每个键都有来源 key，且无未归类组', () => {
  const keys = new Set(vars.map((v) => v.key));
  for (const key of Object.keys(semantic)) {
    assert.equal(keys.has(`semantic.${key}`), true, key);
  }
  assert.equal(themeVarGroups.some((group) => group.title === UNCLASSIFIED_GROUP_TITLE), false);
});

test('registry 唯一：var 名与 util 不重复，文字色 util 不带 text 前缀', () => {
  assert.equal(new Set(vars.map((v) => v.name)).size, vars.length);
  const utils = vars.flatMap((v) => (v.util ? [v.util] : []));
  assert.equal(new Set(utils).size, utils.length);
  for (const util of utils) assert.equal(util.startsWith('--color-text-'), false, util);
});
