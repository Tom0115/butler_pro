import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clampPage, pageCountOf, slicePage } from './derive-rows';

test('pageCountOf', () => {
  assert.equal(pageCountOf(0, 20), 1);
  assert.equal(pageCountOf(41, 20), 3);
  assert.equal(pageCountOf(40, 20), 2);
  assert.equal(pageCountOf(10, 0), 10);
});

test('clampPage 钳制到 [1, maxPage]', () => {
  assert.equal(clampPage(0, 100, 20), 1);
  assert.equal(clampPage(99, 100, 20), 5);
  assert.equal(clampPage(3, 100, 20), 3);
});

test('slicePage 本地切片', () => {
  const rows = [1, 2, 3, 4, 5];
  assert.deepEqual(slicePage(rows, 2, 2), [3, 4]);
  assert.deepEqual(slicePage(rows, 9, 2), [5]);
  assert.deepEqual(slicePage(rows, 1, 10), [1, 2, 3, 4, 5]);
  assert.deepEqual(slicePage(rows, 1, 0), [1, 2, 3, 4, 5]);
});
