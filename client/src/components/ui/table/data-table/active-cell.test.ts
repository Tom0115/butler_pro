import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activeCellStillVisible, isSameActiveCell } from './active-cell';

test('isSameActiveCell 按 rowKey + columnKey 判等', () => {
  const cell = { rowKey: 'r1', columnKey: 'name' };
  assert.equal(isSameActiveCell(cell, 'r1', 'name'), true);
  assert.equal(isSameActiveCell(cell, 'r1', 'spec'), false);
  assert.equal(isSameActiveCell(cell, 'r2', 'name'), false);
  assert.equal(isSameActiveCell(null, 'r1', 'name'), false);
});

test('activeCellStillVisible 行或列消失即失效', () => {
  const cell = { rowKey: 'r1', columnKey: 'name' };
  assert.equal(activeCellStillVisible(null, [], []), true);
  assert.equal(activeCellStillVisible(cell, ['r1', 'r2'], ['name']), true);
  assert.equal(activeCellStillVisible(cell, ['r2'], ['name']), false);
  assert.equal(activeCellStillVisible(cell, ['r1'], ['spec']), false);
  assert.equal(activeCellStillVisible(cell, [], ['name']), false);
});
