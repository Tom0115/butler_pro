import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MIN_COLUMN_WIDTH } from '../data-table/columns';
import {
  normalizeSuggestConfig,
  resolveSuggestStripLane,
  suggestConfig,
} from './suggest-config';

test('默认 Suggest 配置满足尺寸、行网格与关系不变量', () => {
  const cfg = suggestConfig;
  for (const height of [
    cfg.table.headerHeight,
    cfg.table.rowHeight,
    cfg.table.stackedRowHeight,
    cfg.table.emptyHeight,
    cfg.table.footerHeight,
    cfg.list.rowHeight,
    cfg.list.emptyHeight,
    cfg.list.footerHeight,
  ]) {
    assert.equal(Number.isInteger(height), true);
    assert.equal(height > 0, true);
    assert.equal(height % 4, 0);
  }
  assert.equal(cfg.panel.border >= 0, true);
  assert.equal(cfg.table.minWidth <= cfg.table.maxWidth, true);
  assert.equal(cfg.list.minWidth <= cfg.list.maxWidth, true);
  assert.equal(cfg.list.defaultWidth >= cfg.list.minWidth, true);
  assert.equal(cfg.list.defaultWidth <= cfg.list.maxWidth, true);
  assert.equal(cfg.table.minVisibleRows >= 1, true);
  assert.equal(cfg.table.minVisibleRows <= cfg.table.maxVisibleRows, true);
  assert.equal(cfg.table.preferredRows >= 1, true);
  assert.equal(cfg.table.preferredRows <= cfg.table.maxVisibleRows, true);
  assert.equal(cfg.list.preferredRows >= 1, true);
  assert.equal(cfg.list.preferredRows <= cfg.list.maxVisibleRows, true);
  assert.equal(cfg.table.skeletonRows <= cfg.table.maxVisibleRows, true);
  assert.equal(cfg.table.columnMinWidth >= MIN_COLUMN_WIDTH, true);
  assert.equal(cfg.table.columnDefaultWidth >= cfg.table.columnMinWidth, true);
  assert.equal(cfg.table.scrollbarMode, 'strip');
  assert.equal(cfg.table.scrollbarSize, 10);
  assert.equal(cfg.table.scrollbarGutter, 7);
  assert.equal(cfg.table.scrollbarRadius, 5);
  assert.equal(resolveSuggestStripLane(cfg.table), 17);
});

test('合法配置覆盖原样生效，高度对齐 4px 网格', () => {
  const cfg = normalizeSuggestConfig({
    panel: { border: 4, margin: 12 },
    table: {
      minWidth: 600,
      maxWidth: 900,
      headerHeight: 44,
      rowHeight: 48,
      stackedRowHeight: 68,
      maxVisibleRows: 8,
      minVisibleRows: 2,
      preferredRows: 5,
      emptyHeight: 180,
      skeletonRows: 5,
      footerHeight: 40,
      cellPaddingX: 16,
      columnDefaultWidth: 140,
      columnMinWidth: 72,
      viewportFitRows: false,
      scrollbarMode: 'overlay',
      scrollbarSize: 12,
      scrollbarGutter: 8,
      scrollbarRadius: 6,
    },
    list: {
      rowHeight: 40,
      maxVisibleRows: 6,
      preferredRows: 4,
      skeletonRows: 4,
      padY: 12,
    },
  });
  assert.equal(cfg.panel.border, 4);
  assert.equal(cfg.panel.margin, 12);
  assert.equal(cfg.table.rowHeight, 48);
  assert.equal(cfg.table.preferredRows, 5);
  assert.equal(cfg.list.preferredRows, 4);
  assert.equal(cfg.table.headerHeight, 44);
  assert.equal(cfg.table.stackedRowHeight, 68);
  assert.equal(cfg.table.emptyHeight, 180);
  assert.equal(cfg.table.skeletonRows, 5);
  assert.equal(cfg.table.viewportFitRows, false);
  assert.equal(cfg.table.columnDefaultWidth, 140);
  assert.equal(cfg.table.columnMinWidth, 72);
  assert.equal(cfg.table.scrollbarMode, 'overlay');
  assert.equal(cfg.table.scrollbarSize, 12);
  assert.equal(cfg.table.scrollbarGutter, 8);
  assert.equal(cfg.table.scrollbarRadius, 6);
  assert.equal(resolveSuggestStripLane(cfg.table), 0);
  assert.equal(cfg.list.rowHeight, 40);
  assert.equal(cfg.list.skeletonRows, 4);
  assert.equal(cfg.list.padY, 12);
});

test('非法值回退与约束钳制', () => {
  const cfg = normalizeSuggestConfig({
    panel: { border: Number.NaN, margin: -1 },
    table: {
      minWidth: 700,
      maxWidth: 400,
      headerHeight: 41,
      rowHeight: 42,
      stackedRowHeight: 1,
      maxVisibleRows: 3,
      minVisibleRows: 9,
      preferredRows: 99,
      skeletonRows: 8,
      emptyHeight: '160' as unknown as number,
      footerHeight: Number.POSITIVE_INFINITY,
      cellPaddingX: 999,
      columnDefaultWidth: 20,
      columnMinWidth: 10,
      viewportFitRows: 'yes' as unknown as boolean,
      scrollbarMode: 'mixed' as unknown as 'strip',
      scrollbarSize: 999,
      scrollbarGutter: -1,
      scrollbarRadius: Number.NaN,
    },
    list: {
      minWidth: 500,
      maxWidth: 300,
      defaultWidth: 900,
      maxVisibleRows: 2,
      preferredRows: 0,
      skeletonRows: 9,
      rowHeight: 35,
      footerHeight: 0,
    },
  });
  assert.equal(cfg.panel.border, 2);
  assert.equal(cfg.panel.margin, 0);
  assert.equal(cfg.table.minWidth, 700);
  assert.equal(cfg.table.maxWidth, 700);
  assert.equal(cfg.table.headerHeight, 40);
  assert.equal(cfg.table.rowHeight, 44);
  assert.equal(cfg.table.stackedRowHeight, 24);
  assert.equal(cfg.table.maxVisibleRows, 3);
  assert.equal(cfg.table.minVisibleRows, 3);
  assert.equal(cfg.table.preferredRows, 3);
  assert.equal(cfg.table.skeletonRows, 3);
  assert.equal(cfg.table.emptyHeight, 160);
  assert.equal(cfg.table.footerHeight, 36);
  assert.equal(cfg.table.cellPaddingX, 48);
  assert.equal(cfg.table.columnMinWidth, MIN_COLUMN_WIDTH);
  assert.equal(cfg.table.columnDefaultWidth, MIN_COLUMN_WIDTH);
  assert.equal(cfg.table.viewportFitRows, true);
  assert.equal(cfg.table.scrollbarMode, 'strip');
  assert.equal(cfg.table.scrollbarSize, 24);
  assert.equal(cfg.table.scrollbarGutter, 0);
  assert.equal(cfg.table.scrollbarRadius, 5);
  assert.equal(resolveSuggestStripLane(cfg.table), 24);
  assert.equal(cfg.list.minWidth, 500);
  assert.equal(cfg.list.maxWidth, 500);
  assert.equal(cfg.list.defaultWidth, 500);
  assert.equal(cfg.list.maxVisibleRows, 2);
  assert.equal(cfg.list.preferredRows, 1);
  assert.equal(cfg.list.skeletonRows, 2);
  assert.equal(cfg.list.rowHeight, 36);
  assert.equal(cfg.list.footerHeight, 32);
});
