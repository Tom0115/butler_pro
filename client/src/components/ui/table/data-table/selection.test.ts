import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  pageSelectionPhase,
  togglePageSelection,
  toggleRowSelection,
} from './selection';

test('pageSelectionPhase 三态与空页', () => {
  const selected = new Set(['a', 'b']);
  assert.equal(pageSelectionPhase([], selected), 'none');
  assert.equal(pageSelectionPhase(['c', 'd'], selected), 'none');
  assert.equal(pageSelectionPhase(['a', 'c'], selected), 'some');
  assert.equal(pageSelectionPhase(['a', 'b'], selected), 'all');
});

test('togglePageSelection 当前页全选/取消并保留跨页选择', () => {
  assert.deepEqual(togglePageSelection(['x'], ['a', 'b']), ['x', 'a', 'b']);
  assert.deepEqual(togglePageSelection(['x', 'a', 'b'], ['a', 'b']), ['x']);
  assert.deepEqual(togglePageSelection(['a', 'b'], ['c']), ['a', 'b', 'c']);
  assert.deepEqual(togglePageSelection([], ['a', 'a']), ['a']);
});

test('toggleRowSelection 去重切换', () => {
  assert.deepEqual(toggleRowSelection([], 'a'), ['a']);
  assert.deepEqual(toggleRowSelection(['a'], 'a'), []);
  assert.deepEqual(toggleRowSelection(['a'], 'b'), ['a', 'b']);
});
