import assert from 'node:assert/strict';
import { test } from 'node:test';
import { usePagination } from './use-pagination.js';

// 页码回收（2026-10-29）：删行/批量删除后 total 变小，页码必须跟着回收，
// 否则服务端 skip 越界 → 空表 + 分页条仍写「共 N 条」，看着像数据丢了。

test('clampTo: 末页被删空后拉回新的末页', () => {
  const { page, setPage, clampTo } = usePagination(10);
  setPage(2);
  // 15 → 删 5 → 10 条：只剩 1 页
  clampTo(10);
  assert.equal(page.value, 1);
});

test('clampTo: 未越界时不动，也不会把页码推大', () => {
  const { page, setPage, clampTo } = usePagination(10);
  setPage(1);
  clampTo(100); // 10 页，当前第 1 页合法
  assert.equal(page.value, 1);
  setPage(3);
  clampTo(100);
  assert.equal(page.value, 3);
});

test('clampTo: total 未知（首屏）不动作，全删光回第 1 页', () => {
  const { page, setPage, clampTo } = usePagination(10);
  setPage(5);
  clampTo(undefined);
  assert.equal(page.value, 5);
  clampTo(0);
  assert.equal(page.value, 1);
});

test('pageCount: 跟随 pageSize 变化（0 条也算 1 页）', () => {
  const { pageCount, setPageSize, pageSize } = usePagination(10);
  assert.equal(pageCount(0), 1);
  assert.equal(pageCount(1), 1);
  assert.equal(pageCount(21), 3);
  setPageSize(50);
  assert.equal(pageCount(21), 1);
  assert.equal(pageSize.value, 50);
});
