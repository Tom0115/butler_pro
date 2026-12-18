import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mergeKeys,
  pageSelectionPhase,
  pruneSelection,
  removeKeys,
  rowKeyOf,
  rowKeysOf,
  toggleKey,
} from './selection';

interface Row {
  id: string;
  name: string;
}

test('rowKeyOf 字段名/函数/缺省下标', () => {
  const rows: Row[] = [
    { id: 'r1', name: 'a' },
    { id: 'r2', name: 'b' },
  ];
  assert.equal(rowKeyOf(rows[0]!, 'id', 0), 'r1');
  assert.equal(rowKeyOf(rows[1]!, (row) => `k-${row.id}`, 1), 'k-r2');
  assert.equal(rowKeyOf(rows[0]!, undefined, 7), '7');
  assert.deepEqual(rowKeysOf(rows, 'id'), ['r1', 'r2']);
});

test('toggleKey 增删', () => {
  assert.deepEqual(toggleKey(['a', 'b'], 'c'), ['a', 'b', 'c']);
  assert.deepEqual(toggleKey(['a', 'b', 'c'], 'b'), ['a', 'c']);
});

test('mergeKeys 去重保序', () => {
  assert.deepEqual(mergeKeys(['a', 'b'], ['b', 'c', 'd']), ['a', 'b', 'c', 'd']);
  assert.deepEqual(mergeKeys([], []), []);
});

test('removeKeys 批量移除', () => {
  assert.deepEqual(removeKeys(['a', 'b', 'c', 'd'], ['b', 'd']), ['a', 'c']);
});

test('pruneSelection 剪掉不存在的键', () => {
  assert.deepEqual(pruneSelection(['a', 'b', 'x'], new Set(['a', 'b', 'c'])), ['a', 'b']);
  assert.deepEqual(pruneSelection(['x'], new Set(['a'])), []);
});

test('pageSelectionPhase 三态', () => {
  const selected = new Set(['a', 'x']);
  assert.equal(pageSelectionPhase(['a', 'b'], selected), 'some');
  assert.equal(pageSelectionPhase(['a'], selected), 'all');
  assert.equal(pageSelectionPhase(['b'], selected), 'none');
  assert.equal(pageSelectionPhase([], selected), 'none');
});
