import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ROW_HEIGHT,
  MAX_ROW_HEIGHT,
  MIN_ROW_HEIGHT,
  resolveTableMetrics,
} from './metrics';

test('resolveTableMetrics 默认值、表头跟随行高与整数取整', () => {
  assert.deepEqual(resolveTableMetrics(), {
    rowHeight: DEFAULT_ROW_HEIGHT,
    headerHeight: DEFAULT_ROW_HEIGHT,
  });
  assert.deepEqual(resolveTableMetrics(36), { rowHeight: 36, headerHeight: 36 });
  assert.deepEqual(resolveTableMetrics(52, 36), { rowHeight: 52, headerHeight: 36 });
  assert.deepEqual(resolveTableMetrics(36.4, 35.6), { rowHeight: 36, headerHeight: 36 });
});

test('resolveTableMetrics 非法值兜底与上下界钳制', () => {
  assert.deepEqual(resolveTableMetrics(0, -1), {
    rowHeight: DEFAULT_ROW_HEIGHT,
    headerHeight: DEFAULT_ROW_HEIGHT,
  });
  assert.deepEqual(resolveTableMetrics(Number.NaN, Number.POSITIVE_INFINITY), {
    rowHeight: DEFAULT_ROW_HEIGHT,
    headerHeight: DEFAULT_ROW_HEIGHT,
  });
  assert.deepEqual(resolveTableMetrics(1, 9999), {
    rowHeight: MIN_ROW_HEIGHT,
    headerHeight: MAX_ROW_HEIGHT,
  });
});
