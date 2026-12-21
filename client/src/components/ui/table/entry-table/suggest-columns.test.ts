import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSuggestTableColumns, resolveSuggestPersistenceKey } from './suggest-columns';
import type { EntrySuggestColumn } from './types';

const columns: EntrySuggestColumn[] = [
  { key: 'name', title: '名称', width: 180, minWidth: 96, align: 'left' },
  { key: 'spec', title: '规格', width: '96px', minWidth: 40 },
  { key: 'unit', title: '单位', align: 'center', resizable: false },
  { key: 'price', title: '销售价', width: 80, resizable: true, align: 'right' },
];

test('buildSuggestTableColumns 映射权重、最小宽、slot、resizable 与 hideable', () => {
  const plan = buildSuggestTableColumns(columns);
  assert.deepEqual(
    plan.slotColumns.map((entry) => entry.slot),
    ['sg-cell-0', 'sg-cell-1', 'sg-cell-2', 'sg-cell-3'],
  );
  assert.equal(plan.slotColumns[0]?.column, columns[0]);
  assert.deepEqual(
    plan.columns.map((column) => column.key),
    ['name', 'spec', 'unit', 'price'],
  );
  assert.deepEqual(plan.columns[0], {
    key: 'name',
    title: '名称',
    align: 'left',
    flex: 180,
    minWidth: 96,
    slot: 'sg-cell-0',
    resizable: true,
    hideable: false,
  });
  assert.equal(plan.columns[1]?.flex, 96);
  assert.equal(plan.columns[1]?.minWidth, 60);
  assert.equal(plan.columns[1]?.resizable, true);
  assert.equal(plan.columns[2]?.flex, 120);
  assert.equal(plan.columns[2]?.resizable, false);
  assert.equal(plan.columns[3]?.resizable, true);
  assert.equal(plan.columns.every((column) => column.hideable === false), true);
});

test('resolveSuggestPersistenceKey 显式 key 去空白并统一加 suggest 前缀', () => {
  assert.equal(resolveSuggestPersistenceKey(columns, 'product'), 'suggest.product');
  assert.equal(resolveSuggestPersistenceKey(columns, '  product  '), 'suggest.product');
});

test('resolveSuggestPersistenceKey 未配置或空白回退稳定自动签名', () => {
  const auto = resolveSuggestPersistenceKey(columns);
  assert.match(auto, /^suggest\.auto\.[0-9a-f]{8}$/);
  assert.equal(resolveSuggestPersistenceKey(columns, ''), auto);
  assert.equal(resolveSuggestPersistenceKey(columns, '   '), auto);
  assert.equal(resolveSuggestPersistenceKey(columns.map((column) => ({ ...column }))), auto);
});

test('resolveSuggestPersistenceKey 列结构或宽度约束变化时自动 key 变化', () => {
  const base = resolveSuggestPersistenceKey(columns);
  const reordered = resolveSuggestPersistenceKey([...columns].reverse());
  const renamed = resolveSuggestPersistenceKey(
    columns.map((column, index) =>
      index === 0 ? { ...column, key: 'title' } : column,
    ),
  );
  const minChanged = resolveSuggestPersistenceKey(
    columns.map((column, index) =>
      index === 0 ? { ...column, minWidth: 120 } : column,
    ),
  );
  const resizeChanged = resolveSuggestPersistenceKey(
    columns.map((column, index) =>
      index === 2 ? { ...column, resizable: true } : column,
    ),
  );
  const widthChanged = resolveSuggestPersistenceKey(
    columns.map((column, index) =>
      index === 0 ? { ...column, width: 240 } : column,
    ),
  );
  assert.notEqual(reordered, base);
  assert.notEqual(renamed, base);
  assert.notEqual(minChanged, base);
  assert.notEqual(resizeChanged, base);
  assert.equal(widthChanged, base);
});
