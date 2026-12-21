import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CELL_PADDING_X,
  DEFAULT_ROW_HEIGHT,
  MAX_CELL_PADDING_X,
  MAX_ROW_HEIGHT,
  MIN_ROW_HEIGHT,
  resolveTableMetrics,
} from './metrics';

test('resolveTableMetrics 默认值、表头跟随行高与整数取整', () => {
  assert.deepEqual(resolveTableMetrics(), {
    rowHeight: DEFAULT_ROW_HEIGHT,
    headerHeight: DEFAULT_ROW_HEIGHT,
    cellPaddingX: DEFAULT_CELL_PADDING_X,
  });
  assert.deepEqual(resolveTableMetrics(36), {
    rowHeight: 36,
    headerHeight: 36,
    cellPaddingX: DEFAULT_CELL_PADDING_X,
  });
  assert.deepEqual(resolveTableMetrics(52, 36), {
    rowHeight: 52,
    headerHeight: 36,
    cellPaddingX: DEFAULT_CELL_PADDING_X,
  });
  assert.deepEqual(resolveTableMetrics(36.4, 35.6), {
    rowHeight: 36,
    headerHeight: 36,
    cellPaddingX: DEFAULT_CELL_PADDING_X,
  });
});

test('resolveTableMetrics 非法值兜底与上下界钳制', () => {
  assert.deepEqual(resolveTableMetrics(0, -1), {
    rowHeight: DEFAULT_ROW_HEIGHT,
    headerHeight: DEFAULT_ROW_HEIGHT,
    cellPaddingX: DEFAULT_CELL_PADDING_X,
  });
  assert.deepEqual(resolveTableMetrics(Number.NaN, Number.POSITIVE_INFINITY), {
    rowHeight: DEFAULT_ROW_HEIGHT,
    headerHeight: DEFAULT_ROW_HEIGHT,
    cellPaddingX: DEFAULT_CELL_PADDING_X,
  });
  assert.deepEqual(resolveTableMetrics(1, 9999), {
    rowHeight: MIN_ROW_HEIGHT,
    headerHeight: MAX_ROW_HEIGHT,
    cellPaddingX: DEFAULT_CELL_PADDING_X,
  });
});

test('resolveTableMetrics cellPaddingX 默认、取整、零值与上下界', () => {
  assert.equal(resolveTableMetrics(undefined, undefined, 14).cellPaddingX, 14);
  assert.equal(resolveTableMetrics(undefined, undefined, 14.6).cellPaddingX, 15);
  assert.equal(resolveTableMetrics(undefined, undefined, 0).cellPaddingX, 0);
  assert.equal(resolveTableMetrics(undefined, undefined, -1).cellPaddingX, DEFAULT_CELL_PADDING_X);
  assert.equal(
    resolveTableMetrics(undefined, undefined, Number.NaN).cellPaddingX,
    DEFAULT_CELL_PADDING_X,
  );
  assert.equal(
    resolveTableMetrics(undefined, undefined, 999).cellPaddingX,
    MAX_CELL_PADDING_X,
  );
});
