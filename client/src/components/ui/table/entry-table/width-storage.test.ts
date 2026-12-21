import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ENTRY_WIDTH_STORAGE_PREFIX,
  clearEntryWidthState,
  emptyEntryWidthState,
  entryWidthStorageKey,
  loadEntryWidthState,
  sanitizeEntryWidthState,
  saveEntryWidthState,
} from './width-storage';
import type { EntryColumn } from './types';

function memoryStorage(initial?: Record<string, string>): Storage {
  const data = new Map(Object.entries(initial ?? {}));
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => Array.from(data.keys())[index] ?? null,
    removeItem: (key) => void data.delete(key),
    setItem: (key, value) => void data.set(key, value),
  };
}

interface Row {
  id: string;
  name: string;
  note: string;
  qty: string;
  tax: string;
  ghost: string;
}

test('entry width storage 双状态回写并兼容无 flexOverrides 的旧 v1', () => {
  const storage = memoryStorage();
  saveEntryWidthState(storage, 'sale.pos', {
    widths: { name: 240, bad: Number.NaN },
    flexOverrides: { note: 180, bad: Number.NaN },
  });
  assert.equal(entryWidthStorageKey('sale.pos'), `${ENTRY_WIDTH_STORAGE_PREFIX}sale.pos`);
  assert.deepEqual(loadEntryWidthState(storage, 'sale.pos'), {
    widths: { name: 240 },
    flexOverrides: { note: 180 },
  });

  storage.setItem(
    entryWidthStorageKey('legacy'),
    JSON.stringify({ v: 1, widths: { name: 200 } }),
  );
  assert.deepEqual(loadEntryWidthState(storage, 'legacy'), {
    widths: { name: 200 },
    flexOverrides: {},
  });

  clearEntryWidthState(storage, 'legacy');
  assert.equal(storage.getItem(entryWidthStorageKey('legacy')), null);
  assert.deepEqual(loadEntryWidthState(storage, 'legacy'), emptyEntryWidthState());
});

test('entry width storage 坏数据与未知版本回退空状态', () => {
  const storage = memoryStorage({
    [entryWidthStorageKey('a')]: '{bad json',
    [entryWidthStorageKey('b')]: JSON.stringify({ v: 2, widths: { x: 100 } }),
    [entryWidthStorageKey('c')]: JSON.stringify({ v: 1, widths: { x: '100' } }),
  });
  assert.deepEqual(loadEntryWidthState(storage, 'a'), emptyEntryWidthState());
  assert.deepEqual(loadEntryWidthState(storage, 'b'), emptyEntryWidthState());
  assert.deepEqual(loadEntryWidthState(storage, 'c'), emptyEntryWidthState());
  assert.deepEqual(loadEntryWidthState(undefined, 'a'), emptyEntryWidthState());
});

test('sanitizeEntryWidthState 按声明分流、保留动态未知列并钳制', () => {
  const columns: EntryColumn<Row>[] = [
    { key: 'name', title: '品名', minWidth: 90 },
    { key: 'note', title: '备注', flex: 1, minWidth: 120 },
    { key: 'qty', title: '数量' },
    { key: 'tax', title: '税率' },
  ];
  const sanitized = sanitizeEntryWidthState(
    {
      widths: { name: 20, note: 300, qty: 90, tax: 50, dynamic: 50, ghost: 5 },
      flexOverrides: { name: 100, note: 80, qty: 200, tax: 50, dynamic: 400, ghost: 5 },
    },
    columns,
  );
  assert.deepEqual(sanitized, {
    widths: { name: 90, qty: 90, tax: 60, dynamic: 60, ghost: 60 },
    flexOverrides: { note: 120, dynamic: 400, ghost: 60 },
  });

  const nonFinite = sanitizeEntryWidthState(
    {
      widths: { name: Number.NaN },
      flexOverrides: { note: Number.NaN },
    },
    columns,
  );
  assert.deepEqual(nonFinite, { widths: {}, flexOverrides: {} });
});

test('列声明在 flex 与固定之间切换时清洗旧状态', () => {
  const asFlex: EntryColumn<Row>[] = [
    { key: 'name', title: '品名', flex: 1, minWidth: 100 },
  ];
  const asFixed: EntryColumn<Row>[] = [{ key: 'name', title: '品名', minWidth: 100 }];
  const state = { widths: { name: 260 }, flexOverrides: { name: 210 } };
  assert.deepEqual(sanitizeEntryWidthState(state, asFlex), {
    widths: {},
    flexOverrides: { name: 210 },
  });
  assert.deepEqual(sanitizeEntryWidthState(state, asFixed), {
    widths: { name: 260 },
    flexOverrides: {},
  });
});
