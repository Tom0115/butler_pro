import assert from 'node:assert/strict';
import test from 'node:test';
import { themeVarGroups, UNCLASSIFIED_GROUP_TITLE } from './registry.ts';
import { fontSize, semantic, table } from './semantic.ts';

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

test('registry 推导：字号 2xl/3xl 与表格例外保持既有变量名', () => {
  assert.equal(vars.find((v) => v.name === '--bp-text-2xl')?.value, fontSize.xxl);
  assert.equal(vars.find((v) => v.name === '--bp-text-2xl')?.util, '--text-2xl');
  assert.equal(vars.find((v) => v.name === '--bp-text-3xl')?.value, fontSize.xxxl);
  assert.equal(vars.find((v) => v.name === '--tbl-row-h')?.value, table.rowHeight);
  assert.equal(vars.find((v) => v.name === '--tbl-cell-pad-x')?.value, table.cellPadX);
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
