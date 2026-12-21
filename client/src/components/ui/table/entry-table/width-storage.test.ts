import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ENTRY_WIDTH_STORAGE_PREFIX,
  entryWidthStorageKey,
  loadEntryWidths,
  saveEntryWidths,
} from './width-storage';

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

test('entry width storage uses dedicated prefix and round-trips widths', () => {
  const storage = memoryStorage();
  saveEntryWidths(storage, 'sale.pos', { name: 240, qty: 90, bad: Number.NaN });
  assert.equal(entryWidthStorageKey('sale.pos'), `${ENTRY_WIDTH_STORAGE_PREFIX}sale.pos`);
  assert.deepEqual(loadEntryWidths(storage, 'sale.pos'), { name: 240, qty: 90 });
});

test('entry width storage returns empty for corrupt or unknown versions', () => {
  const storage = memoryStorage({
    [entryWidthStorageKey('a')]: '{bad json',
    [entryWidthStorageKey('b')]: JSON.stringify({ v: 2, widths: { x: 100 } }),
    [entryWidthStorageKey('c')]: JSON.stringify({ v: 1, widths: { x: '100' } }),
  });
  assert.deepEqual(loadEntryWidths(storage, 'a'), {});
  assert.deepEqual(loadEntryWidths(storage, 'b'), {});
  assert.deepEqual(loadEntryWidths(storage, 'c'), {});
  assert.deepEqual(loadEntryWidths(undefined, 'a'), {});
});
