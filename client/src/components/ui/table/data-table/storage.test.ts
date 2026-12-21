import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_COLUMN_WIDTH, MIN_COLUMN_WIDTH, emptyTableState } from './columns';
import {
  TABLE_STORAGE_PREFIX,
  clearTableState,
  loadTableState,
  sanitizeTableState,
  saveTableState,
  tableStorageKey,
} from './storage';
import type { DataTableColumn } from './types';

function createStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => void map.delete(key),
    setItem: (key: string, value: string) => void map.set(key, value),
  };
}

interface Row {
  id: string;
  a: string;
  b: string;
  c: string;
}

const columns: DataTableColumn<Row>[] = [
  { key: 'a', title: 'A', minWidth: 90 },
  { key: 'b', title: 'B', hideable: false },
  { key: 'c', title: 'C', flex: 1, minWidth: 100 },
];

test('load/save/clear 读写 v2 双状态并兼容无 flexOverrides 旧数据', () => {
  const storage = createStorage();
  assert.equal(tableStorageKey('product.brand'), `${TABLE_STORAGE_PREFIX}product.brand`);
  assert.deepEqual(loadTableState(storage, 'x'), emptyTableState());

  saveTableState(storage, 'x', {
    widths: { a: 150 },
    visibility: { b: false },
    flexOverrides: { c: 240 },
  });
  assert.deepEqual(loadTableState(storage, 'x'), {
    widths: { a: 150 },
    visibility: { b: false },
    flexOverrides: { c: 240 },
  });

  storage.setItem(
    tableStorageKey('legacy'),
    JSON.stringify({ v: 2, widths: { a: 130 }, visibility: {} }),
  );
  assert.deepEqual(loadTableState(storage, 'legacy'), {
    widths: { a: 130 },
    visibility: {},
    flexOverrides: {},
  });

  storage.setItem(tableStorageKey('bad-json'), '{');
  assert.deepEqual(loadTableState(storage, 'bad-json'), emptyTableState());

  storage.setItem(
    tableStorageKey('bad-version'),
    JSON.stringify({ v: 1, widths: { a: 100 }, visibility: {} }),
  );
  assert.deepEqual(loadTableState(storage, 'bad-version'), emptyTableState());

  storage.setItem(
    tableStorageKey('bad-types'),
    JSON.stringify({ v: 2, widths: { a: '100' }, visibility: {} }),
  );
  assert.deepEqual(loadTableState(storage, 'bad-types'), emptyTableState());

  clearTableState(storage, 'x');
  assert.deepEqual(loadTableState(storage, 'x'), emptyTableState());
});

test('sanitizeTableState 分流 widths/flexOverrides、未知列、恒显列并钳制', () => {
  const sanitized = sanitizeTableState(
    {
      widths: { a: 20, b: 5000, c: 240, ghost: 300 },
      visibility: { a: false, b: false, ghost: true },
      flexOverrides: { a: 200, b: 150, c: 30, ghost: 400 },
    },
    columns,
  );
  assert.deepEqual(sanitized, {
    widths: { a: 90, b: MAX_COLUMN_WIDTH },
    visibility: { a: false },
    flexOverrides: { c: 100 },
  });

  const nonFinite = sanitizeTableState(
    {
      widths: { a: Number.NaN },
      visibility: {},
      flexOverrides: { c: Number.NaN },
    },
    columns,
  );
  assert.deepEqual(nonFinite, { widths: {}, visibility: {}, flexOverrides: {} });
  assert.equal(
    sanitizeTableState(
      { widths: { a: -10 }, visibility: {}, flexOverrides: {} },
      columns,
    ).widths.a,
    90,
  );
  assert.equal(
    sanitizeTableState(
      { widths: { b: -10 }, visibility: {}, flexOverrides: {} },
      columns,
    ).widths.b,
    MIN_COLUMN_WIDTH,
  );
  const flexOnly = sanitizeTableState(
    {
      widths: {},
      visibility: {},
      flexOverrides: { c: 5000 },
    },
    columns,
  );
  assert.equal(flexOnly.flexOverrides.c, MAX_COLUMN_WIDTH);
});

test('sanitizeTableState visibility 归一化为相对默认的差异', () => {
  const visibilityColumns: DataTableColumn<Row>[] = [
    { key: 'a', title: 'A' },
    { key: 'b', title: 'B', defaultHidden: true },
    { key: 'c', title: 'C', hideable: false },
  ];
  const pretty = sanitizeTableState(
    {
      widths: {},
      visibility: { a: true, b: false, c: false, ghost: true },
      flexOverrides: {},
    },
    visibilityColumns,
  );
  assert.deepEqual(pretty.visibility, {});
  const changed = sanitizeTableState(
    {
      widths: {},
      visibility: { a: false, b: true, c: false },
      flexOverrides: {},
    },
    visibilityColumns,
  );
  assert.deepEqual(changed.visibility, { a: false, b: true });
});

test('存储不可用时静默降级', () => {
  const failing = {
    getItem() {
      throw new Error('blocked');
    },
    setItem() {
      throw new Error('quota');
    },
    removeItem() {
      throw new Error('blocked');
    },
  } as unknown as Storage;
  assert.deepEqual(loadTableState(failing, 'x'), emptyTableState());
  assert.doesNotThrow(() => saveTableState(failing, 'x', emptyTableState()));
  assert.doesNotThrow(() => clearTableState(failing, 'x'));
});
