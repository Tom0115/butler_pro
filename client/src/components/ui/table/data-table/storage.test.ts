import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_COLUMN_WIDTH,
  MIN_COLUMN_WIDTH,
  emptyTableState,
} from './columns';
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
}

const columns: DataTableColumn<Row>[] = [
  { key: 'a', title: 'A', minWidth: 90 },
  { key: 'b', title: 'B', hideable: false },
];

test('load/save/clear 读写 v2 状态并容忍坏数据', () => {
  const storage = createStorage();
  assert.equal(tableStorageKey('product.brand'), `${TABLE_STORAGE_PREFIX}product.brand`);
  assert.deepEqual(loadTableState(storage, 'x'), emptyTableState());

  saveTableState(storage, 'x', { widths: { a: 150 }, visibility: { b: false } });
  assert.deepEqual(loadTableState(storage, 'x'), { widths: { a: 150 }, visibility: { b: false } });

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

test('sanitizeTableState 过滤未知列/恒显列并钳制宽度', () => {
  const sanitized = sanitizeTableState(
    {
      widths: { a: 20, b: 5000, ghost: 300 },
      visibility: { a: false, b: false, ghost: true },
    },
    columns,
  );
  assert.deepEqual(sanitized, {
    widths: { a: 90, b: MAX_COLUMN_WIDTH },
    visibility: { a: false },
  });

  const nonFinite = sanitizeTableState(
    { widths: { a: Number.NaN }, visibility: {} },
    columns,
  );
  assert.deepEqual(nonFinite, { widths: {}, visibility: {} });
  assert.equal(sanitizeTableState({ widths: { a: -10 }, visibility: {} }, columns).widths.a, 90);
  assert.equal(sanitizeTableState({ widths: { b: -10 }, visibility: {} }, columns).widths.b, MIN_COLUMN_WIDTH);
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
