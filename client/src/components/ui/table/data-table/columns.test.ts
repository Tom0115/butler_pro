import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_COLUMN_WIDTH,
  FILLER_COLUMN_KEY,
  INDEX_COLUMN_KEY,
  INDEX_COLUMN_WIDTH,
  MAX_COLUMN_WIDTH,
  MIN_COLUMN_WIDTH,
  SELECTION_COLUMN_KEY,
  SELECTION_COLUMN_WIDTH,
  clampColumnWidth,
  resolveTableLayout,
  resolveVisibleKeys,
} from './columns';
import type { DataTableColumn } from './types';

interface Row {
  id: string;
  a: string;
  b: string;
  c: string;
  d: string;
  e: string;
}

const columns: DataTableColumn<Row>[] = [
  { key: 'a', title: 'A' },
  { key: 'b', title: 'B', width: 100, fixed: 'left' },
  { key: 'c', title: 'C', defaultHidden: true },
  { key: 'd', title: 'D', width: 90, fixed: 'right' },
  { key: 'e', title: 'E', width: 80 },
];

test('clampColumnWidth 缺省与上下界', () => {
  assert.equal(clampColumnWidth(100), 100);
  assert.equal(clampColumnWidth(100.6), 101);
  assert.equal(clampColumnWidth(10), MIN_COLUMN_WIDTH);
  assert.equal(clampColumnWidth(99999), MAX_COLUMN_WIDTH);
  assert.equal(clampColumnWidth(40, 90), 90);
  assert.equal(clampColumnWidth(Number.NaN, 90), 90);
  assert.equal(clampColumnWidth(40, MAX_COLUMN_WIDTH + 500), MAX_COLUMN_WIDTH);
});

test('resolveVisibleKeys 默认隐藏、恒显列与全隐藏回退', () => {
  assert.deepEqual(resolveVisibleKeys(columns, {}), new Set(['a', 'b', 'd', 'e']));
  assert.deepEqual(
    resolveVisibleKeys(columns, { a: false, c: true }),
    new Set(['b', 'c', 'd', 'e']),
  );
  assert.deepEqual(
    resolveVisibleKeys(columns, { a: false, c: false, d: false, e: false }),
    new Set(['b']),
  );
  const locked: DataTableColumn<Row>[] = [
    { key: 'a', title: 'A', hideable: false },
    { key: 'b', title: 'B', hideable: false },
  ];
  assert.deepEqual(resolveVisibleKeys(locked, { a: false, b: false }), new Set(['a', 'b']));
});

test('resolveTableLayout 顺序、filler、偏移与总宽', () => {
  const layout = resolveTableLayout({
    columns,
    widths: {},
    visibility: {},
    selectable: true,
    showIndex: true,
  });
  assert.deepEqual(
    layout.items.map((item) => item.key),
    [
      SELECTION_COLUMN_KEY,
      INDEX_COLUMN_KEY,
      'b',
      'a',
      'e',
      'd',
      FILLER_COLUMN_KEY,
    ],
  );
  const byKey = new Map(layout.items.map((item) => [item.key, item]));
  assert.equal(byKey.get(SELECTION_COLUMN_KEY)!.width, SELECTION_COLUMN_WIDTH);
  assert.equal(byKey.get(INDEX_COLUMN_KEY)!.width, INDEX_COLUMN_WIDTH);
  assert.equal(byKey.get('a')!.width, DEFAULT_COLUMN_WIDTH);
  assert.equal(byKey.get(SELECTION_COLUMN_KEY)!.offset, 0);
  assert.equal(byKey.get(INDEX_COLUMN_KEY)!.offset, SELECTION_COLUMN_WIDTH);
  assert.equal(byKey.get('b')!.offset, SELECTION_COLUMN_WIDTH + INDEX_COLUMN_WIDTH);
  assert.equal(byKey.get('d')!.offset, 0);
  assert.equal(layout.fillerIndex, 6);
  assert.equal(layout.leftEdgeIndex, 2);
  assert.equal(layout.rightEdgeIndex, 5);
  assert.equal(
    layout.totalWidth,
    SELECTION_COLUMN_WIDTH + INDEX_COLUMN_WIDTH + 100 + 120 + 80 + 90,
  );
  assert.deepEqual(
    layout.dataColumns.map((item) => item.key),
    ['b', 'a', 'e', 'd'],
  );
});

test('resolveTableLayout 持久宽度覆盖声明宽度并钳制，隐藏列不参与', () => {
  const layout = resolveTableLayout({
    columns,
    widths: { a: 240, e: 5, unknown: 300 },
    visibility: { c: true, e: false },
    selectable: false,
    showIndex: false,
  });
  const byKey = new Map(layout.items.map((item) => [item.key, item]));
  assert.equal(byKey.get('a')!.width, 240);
  assert.equal(byKey.has('e'), false);
  assert.equal(byKey.has('c'), true);
  assert.equal(byKey.get('c')!.width, DEFAULT_COLUMN_WIDTH);
  assert.equal(layout.fillerIndex, layout.items.length - 1);
  assert.deepEqual(layout.items.map((item) => item.key), ['b', 'a', 'c', 'd', FILLER_COLUMN_KEY]);
  assert.equal(layout.totalWidth, 100 + 240 + 120 + 90);
});

test('resolveTableLayout 无右固定列时 filler 在末尾，重复 key 被记录', () => {
  const dup: DataTableColumn<Row>[] = [
    { key: 'a', title: 'A1', width: 100 },
    { key: 'a', title: 'A2', width: 110 },
    { key: 'b', title: 'B', width: 120 },
  ];
  const layout = resolveTableLayout({
    columns: dup,
    widths: {},
    visibility: {},
    selectable: false,
    showIndex: false,
  });
  assert.deepEqual(layout.duplicateKeys, ['a']);
  assert.equal(layout.items[layout.items.length - 1]!.kind, 'filler');
  assert.equal(layout.fillerIndex, layout.items.length - 1);
});

test('resolveTableLayout 空列集返回空 items', () => {
  const layout = resolveTableLayout({
    columns: [],
    widths: {},
    visibility: {},
    selectable: false,
    showIndex: false,
  });
  assert.deepEqual(layout.items, []);
  assert.deepEqual(layout.dataColumns, []);
  assert.equal(layout.totalWidth, 0);
  assert.equal(layout.fillerIndex, -1);
});

test('resolveGridBorders 边界归属：非右固定末列无线、filler 无线、右固定列左侧线', async () => {
  const { resolveGridBorders } = await import('./columns');
  assert.deepEqual(
    resolveGridBorders([
      { kind: 'select', pin: 'left' },
      { kind: 'index', pin: 'left' },
      { kind: 'data', pin: 'left' },
      { kind: 'data', pin: null },
      { kind: 'data', pin: null },
      { kind: 'filler', pin: null },
      { kind: 'data', pin: 'right' },
      { kind: 'data', pin: 'right' },
    ]),
    ['right', 'right', 'right', 'right', null, null, 'left', 'left'],
  );
  assert.deepEqual(
    resolveGridBorders([
      { kind: 'data', pin: null },
      { kind: 'data', pin: null },
      { kind: 'filler', pin: null },
    ]),
    ['right', null, null],
  );
});
