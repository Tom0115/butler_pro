import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MIN_COLUMN_WIDTH } from './columns';
import { resizeWidthAt, snappedLineWidth } from './resize';

test('resizeWidthAt 正向/反向拖动与最小宽度钳制', () => {
  assert.equal(resizeWidthAt(120, 30, false), 150);
  assert.equal(resizeWidthAt(120, 30, true), 90);
  assert.equal(resizeWidthAt(120, -100, false), MIN_COLUMN_WIDTH);
  assert.equal(resizeWidthAt(120, 100, true), MIN_COLUMN_WIDTH);
  assert.equal(resizeWidthAt(120, 5.4, false), 125);
  assert.equal(resizeWidthAt(120, -50, false, 100), 100);
  assert.equal(resizeWidthAt(120, 30, false, 200), 200);
});

test('snappedLineWidth 对齐整数设备像素', () => {
  assert.equal(snappedLineWidth(1), 2);
  assert.equal(snappedLineWidth(1.25), 2.4);
  assert.equal(snappedLineWidth(1.5), 2);
  assert.equal(snappedLineWidth(1.75), 4 / 1.75);
  assert.equal(snappedLineWidth(2), 2);
  assert.equal(snappedLineWidth(1.1), 2 / 1.1);
  assert.equal(snappedLineWidth(0), 2);
  assert.equal(snappedLineWidth(Number.NaN), 2);
});
