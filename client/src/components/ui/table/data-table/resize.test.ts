import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MIN_COLUMN_WIDTH } from './columns';
import { resizeWidthAt } from './resize';

test('resizeWidthAt 正向/反向拖动与最小宽度钳制', () => {
  assert.equal(resizeWidthAt(120, 30, false), 150);
  assert.equal(resizeWidthAt(120, 30, true), 90);
  assert.equal(resizeWidthAt(120, -100, false), MIN_COLUMN_WIDTH);
  assert.equal(resizeWidthAt(120, 100, true), MIN_COLUMN_WIDTH);
  assert.equal(resizeWidthAt(120, 5.4, false), 125);
  assert.equal(resizeWidthAt(120, -50, false, 100), 100);
  assert.equal(resizeWidthAt(120, 30, false, 200), 200);
});
