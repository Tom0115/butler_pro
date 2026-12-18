import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clearTableLayout,
  loadTableLayout,
  saveTableLayout,
  tableStorageKey,
  TABLE_STORAGE_PREFIX,
} from './persistence';

class FakeStorage implements Storage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

const layout = {
  v: 1 as const,
  widths: { name: 180 },
  order: ['name', 'status'],
  visibility: { remark: false },
};

test('存储键命名空间', () => {
  assert.equal(tableStorageKey('product.list'), `${TABLE_STORAGE_PREFIX}product.list`);
  assert.equal(TABLE_STORAGE_PREFIX, 'butler.table.v1:');
});

test('load/save roundtrip', () => {
  const storage = new FakeStorage();
  assert.equal(loadTableLayout(storage, 'k1'), null);
  saveTableLayout(storage, 'k1', layout);
  assert.deepEqual(loadTableLayout(storage, 'k1'), layout);
});

test('脏数据安全拒绝', () => {
  const storage = new FakeStorage();
  storage.setItem(tableStorageKey('bad'), '{broken json');
  assert.equal(loadTableLayout(storage, 'bad'), null);
  storage.setItem(tableStorageKey('bad'), JSON.stringify({ v: 2, widths: {}, order: [], visibility: {} }));
  assert.equal(loadTableLayout(storage, 'bad'), null);
  storage.setItem(tableStorageKey('bad'), JSON.stringify({ v: 1, widths: { a: 'wide' }, order: [], visibility: {} }));
  assert.equal(loadTableLayout(storage, 'bad'), null);
});

test('无 storage 环境静默', () => {
  assert.equal(loadTableLayout(undefined, 'k'), null);
  saveTableLayout(undefined, 'k', layout);
  clearTableLayout(undefined, 'k');
});

test('clearTableLayout 清键', () => {
  const storage = new FakeStorage();
  saveTableLayout(storage, 'k2', layout);
  clearTableLayout(storage, 'k2');
  assert.equal(loadTableLayout(storage, 'k2'), null);
});
