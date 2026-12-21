import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSuggestTableColumns,
  resolveSuggestFlex,
  resolveSuggestItemKey,
  resolveSuggestPersistenceKey,
} from './suggest-columns';
import { suggestConfig } from './suggest-config';
import type { EntrySuggestColumn } from './types';

const TABLE = suggestConfig.table;

const columns: EntrySuggestColumn[] = [
  { key: 'name', title: '名称', width: 180, minWidth: 96, align: 'left' },
  { key: 'spec', title: '规格', width: '96px', minWidth: 40 },
  { key: 'unit', title: '单位', align: 'center', resizable: false },
  { key: 'price', title: '销售价', width: 80, resizable: true, align: 'right' },
];

test('resolveSuggestItemKey 使用 itemKey，缺失或空串回退下标字符串', () => {
  assert.equal(resolveSuggestItemKey((item: { id: string }) => item.id, { id: 'p1' }, 3), 'p1');
  assert.equal(resolveSuggestItemKey(undefined, { id: 'p1' }, 3), '3');
  assert.equal(resolveSuggestItemKey(() => '', { id: 'p1' }, 3), '3');
  assert.equal(resolveSuggestItemKey((item: { id: number }) => String(item.id), { id: 0 }, 5), '0');
});

test('resolveSuggestFlex 仅接受正有限数字', () => {
  assert.equal(resolveSuggestFlex(1), 1);
  assert.equal(resolveSuggestFlex(1.5), 1.5);
  assert.equal(resolveSuggestFlex(0), null);
  assert.equal(resolveSuggestFlex(-1), null);
  assert.equal(resolveSuggestFlex(Number.NaN), null);
  assert.equal(resolveSuggestFlex(Number.POSITIVE_INFINITY), null);
  assert.equal(resolveSuggestFlex(undefined), null);
});

test('buildSuggestTableColumns 默认映射固定宽度、最小宽、slot 与 resizable', () => {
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
    width: 180,
    minWidth: 96,
    slot: 'sg-cell-0',
    resizable: true,
    hideable: false,
  });
  assert.equal(plan.columns[1]?.width, 96);
  assert.equal(plan.columns[1]?.minWidth, TABLE.columnMinWidth);
  assert.equal(plan.columns[2]?.width, TABLE.columnDefaultWidth);
  assert.equal(plan.columns[2]?.resizable, false);
  assert.equal(plan.columns[3]?.resizable, true);
  assert.equal(plan.columns.every((column) => column.hideable === false), true);
  assert.equal(plan.columns.every((column) => column.flex === undefined), true);
});

test('buildSuggestTableColumns 显式合法 flex 才转 flex 列且不再带 width', () => {
  const plan = buildSuggestTableColumns<unknown>([
    { key: 'name', title: '名称', width: 180, flex: 2, minWidth: 96 },
    { key: 'spec', title: '规格', width: 120, flex: 0 },
    { key: 'unit', title: '单位', width: 72, flex: -1 },
    { key: 'remark', title: '备注', flex: 1 },
  ]);
  assert.equal(plan.columns[0]?.flex, 2);
  assert.equal('width' in plan.columns[0]!, false);
  assert.equal(plan.columns[1]?.width, 120);
  assert.equal(plan.columns[1]?.flex, undefined);
  assert.equal(plan.columns[2]?.width, 72);
  assert.equal(plan.columns[3]?.flex, 1);
  assert.equal(plan.columns[3]?.width, undefined);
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

test('resolveSuggestPersistenceKey 列结构、宽度或模式变化时自动 key 变化', () => {
  const base = resolveSuggestPersistenceKey(columns);
  const reordered = resolveSuggestPersistenceKey([...columns].reverse());
  const renamed = resolveSuggestPersistenceKey(
    columns.map((column, index) =>
      index === 0 ? { ...column, key: 'title' } : column,
    ),
  );
  const widthChanged = resolveSuggestPersistenceKey(
    columns.map((column, index) =>
      index === 0 ? { ...column, width: 240 } : column,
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
  const flexChanged = resolveSuggestPersistenceKey(
    columns.map((column, index) =>
      index === 0 ? { ...column, flex: 1 } : column,
    ),
  );
  assert.notEqual(reordered, base);
  assert.notEqual(renamed, base);
  assert.notEqual(widthChanged, base);
  assert.notEqual(minChanged, base);
  assert.notEqual(resizeChanged, base);
  assert.notEqual(flexChanged, base);
});
