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
  allocateFlexWidths,
  flexDeclarationIssue,
  isFlexColumn,
  resolveFlexMinWidth,
  resolveTableLayout,
  resolveVisibleKeys,
  normalizeVisibilityOverrides,
  toggleVisibilityOverrides,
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
      FILLER_COLUMN_KEY,
      'd',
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
  assert.equal(layout.fillerIndex, 5);
  assert.equal(layout.leftEdgeIndex, 2);
  assert.equal(layout.rightEdgeIndex, 6);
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
  assert.equal(layout.fillerIndex, layout.items.length - 2);
  assert.deepEqual(layout.items.map((item) => item.key), ['b', 'a', 'c', FILLER_COLUMN_KEY, 'd']);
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

test('显隐 override 只保存相对声明默认的差异并归一化', () => {
  const visibilityColumns: DataTableColumn<Row>[] = [
    { key: 'a', title: 'A' },
    { key: 'b', title: 'B' },
    { key: 'c', title: 'C', defaultHidden: true },
    { key: 'd', title: 'D', hideable: false },
  ];
  assert.deepEqual(normalizeVisibilityOverrides(visibilityColumns, {}), {});
  assert.deepEqual(
    normalizeVisibilityOverrides(visibilityColumns, { a: true, b: true }),
    {},
  );
  assert.deepEqual(
    normalizeVisibilityOverrides(visibilityColumns, {
      a: false,
      b: false,
      c: true,
      d: false,
      ghost: true,
    }),
    { a: false, b: false, c: true },
  );
  assert.deepEqual(
    normalizeVisibilityOverrides(visibilityColumns, { c: true }),
    { c: true },
  );
  assert.equal(
    normalizeVisibilityOverrides(visibilityColumns, { a: false })['d'],
    undefined,
  );
});

test('toggleVisibilityOverrides 支持默认隐藏、恒显与最后一列保护', () => {
  const visibilityColumns: DataTableColumn<Row>[] = [
    { key: 'a', title: 'A' },
    { key: 'b', title: 'B' },
    { key: 'c', title: 'C', defaultHidden: true },
    { key: 'd', title: 'D', hideable: false },
  ];
  const hideA = toggleVisibilityOverrides(visibilityColumns, {}, 'a');
  assert.deepEqual(hideA, { a: false });
  const showA = toggleVisibilityOverrides(visibilityColumns, hideA, 'a');
  assert.deepEqual(showA, {});
  const showC = toggleVisibilityOverrides(visibilityColumns, {}, 'c');
  assert.deepEqual(showC, { c: true });
  const baseVisibility: Record<string, boolean> = {};
  assert.equal(
    toggleVisibilityOverrides(visibilityColumns, baseVisibility, 'd'),
    baseVisibility,
  );
  const onlyA = toggleVisibilityOverrides(
    [
      { key: 'a', title: 'A' },
      { key: 'd', title: 'D', hideable: false },
    ],
    { a: false },
    'd',
  );
  assert.deepEqual(onlyA, { a: false });
  const lockedOnly: DataTableColumn<Row>[] = [
    { key: 'a', title: 'A' },
    { key: 'b', title: 'B' },
  ];
  const hiddenA = toggleVisibilityOverrides(lockedOnly, {}, 'a');
  assert.deepEqual(hiddenA, { a: false });
  const protectedB = toggleVisibilityOverrides(lockedOnly, hiddenA, 'b');
  assert.equal(protectedB, hiddenA);
});

test('flexDeclarationIssue 非法组合与优先级兜底', () => {
  assert.equal(flexDeclarationIssue({ key: 'a', title: 'A' }), null);
  assert.equal(flexDeclarationIssue({ key: 'a', title: 'A', flex: 1 }), null);
  assert.equal(
    flexDeclarationIssue({ key: 'a', title: 'A', flex: 1, width: 100 }),
    'width-conflict',
  );
  assert.equal(
    flexDeclarationIssue({ key: 'a', title: 'A', flex: 1, fixed: 'left' }),
    'fixed-conflict',
  );
  assert.equal(flexDeclarationIssue({ key: 'a', title: 'A', flex: 0 }), 'invalid');
  assert.equal(flexDeclarationIssue({ key: 'a', title: 'A', flex: -1 }), 'invalid');
  assert.equal(
    flexDeclarationIssue({ key: 'a', title: 'A', flex: Number.NaN }),
    'invalid',
  );
  assert.equal(isFlexColumn({ key: 'a', title: 'A', flex: 2 }), true);
  assert.equal(isFlexColumn({ key: 'a', title: 'A', flex: 2, width: 120 }), false);
  assert.equal(resolveFlexMinWidth({ key: 'a', title: 'A', flex: 1 }), MIN_COLUMN_WIDTH);
  assert.equal(
    resolveFlexMinWidth({ key: 'a', title: 'A', flex: 1, minWidth: 150 }),
    150,
  );
  assert.equal(
    resolveFlexMinWidth({ key: 'a', title: 'A', flex: 1, minWidth: MAX_COLUMN_WIDTH + 50 }),
    MAX_COLUMN_WIDTH,
  );
});

test('allocateFlexWidths 精确分配、触底重分配与整数取整', () => {
  const candidates = [
    { key: 'a', flex: 2, min: 200 },
    { key: 'b', flex: 1, min: 60 },
  ];
  assert.deepEqual([...allocateFlexWidths(candidates, null)], [
    ['a', 200],
    ['b', 60],
  ]);
  assert.deepEqual([...allocateFlexWidths(candidates, 260)], [
    ['a', 200],
    ['b', 60],
  ]);
  assert.deepEqual([...allocateFlexWidths(candidates, 100)], [
    ['a', 200],
    ['b', 60],
  ]);
  assert.deepEqual([...allocateFlexWidths(candidates, 300)], [
    ['a', 200],
    ['b', 100],
  ]);
  assert.deepEqual([...allocateFlexWidths(candidates, 320)], [
    ['a', 213],
    ['b', 107],
  ]);
  const equalTwo = [
    { key: 'a', flex: 1, min: 60 },
    { key: 'b', flex: 1, min: 60 },
    { key: 'c', flex: 1, min: 60 },
  ];
  const equal180 = allocateFlexWidths(equalTwo, 180);
  assert.deepEqual([...equal180.values()], [60, 60, 60]);
  const apportioned = allocateFlexWidths(equalTwo, 200);
  assert.deepEqual([...apportioned.entries()], [
    ['a', 67],
    ['b', 67],
    ['c', 66],
  ]);
  assert.equal(
    [...apportioned.values()].reduce((sum, width) => sum + width, 0),
    200,
  );
  const redistributed = allocateFlexWidths(
    [
      { key: 'a', flex: 2, min: 250 },
      { key: 'b', flex: 1, min: 60 },
    ],
    320,
  );
  assert.deepEqual([...redistributed.entries()], [
    ['a', 250],
    ['b', 70],
  ]);
});

test('resolveTableLayout flex 单列/多列分配、minWidth 与溢出', () => {
  const flexColumns: DataTableColumn<Row>[] = [
    { key: 'a', title: 'A', width: 150 },
    { key: 'b', title: 'B', flex: 1 },
    { key: 'c', title: 'C', flex: 2 },
  ];
  const layout = resolveTableLayout({
    columns: flexColumns,
    widths: {},
    visibility: {},
    selectable: false,
    showIndex: false,
    availableWidth: 450,
  });
  const byKey = new Map(layout.items.map((item) => [item.key, item]));
  assert.equal(byKey.get('a')!.width, 150);
  assert.equal(byKey.get('b')!.width, 100);
  assert.equal(byKey.get('c')!.width, 200);
  assert.equal(layout.totalWidth, 450);
  assert.equal(byKey.get(FILLER_COLUMN_KEY)!.width, 0);
  assert.equal(layout.fillerIndex, layout.items.length - 1);

  const narrow = resolveTableLayout({
    columns: [
      { key: 'a', title: 'A', width: 150 },
      { key: 'b', title: 'B', flex: 2, minWidth: 250 },
      { key: 'c', title: 'C', flex: 1 },
    ],
    widths: {},
    visibility: {},
    selectable: false,
    showIndex: false,
    availableWidth: 300,
  });
  const narrowByKey = new Map(narrow.items.map((item) => [item.key, item]));
  assert.equal(narrowByKey.get('b')!.width, 250);
  assert.equal(narrowByKey.get('c')!.width, 60);
  assert.equal(narrow.totalWidth, 460);

  const redistribute = resolveTableLayout({
    columns: [
      { key: 'a', title: 'A', width: 150 },
      { key: 'b', title: 'B', flex: 2, minWidth: 250 },
      { key: 'c', title: 'C', flex: 1 },
    ],
    widths: {},
    visibility: {},
    selectable: false,
    showIndex: false,
    availableWidth: 470,
  });
  const redistributeByKey = new Map(redistribute.items.map((item) => [item.key, item]));
  assert.equal(redistributeByKey.get('b')!.width, 250);
  assert.equal(redistributeByKey.get('c')!.width, 70);
  assert.equal(redistribute.totalWidth, 470);
});

test('resolveTableLayout flexOverrides 与 preview 退出弹性池并兼容旧字段', () => {
  const flexColumns: DataTableColumn<Row>[] = [
    { key: 'a', title: 'A', width: 100 },
    { key: 'b', title: 'B', flex: 1 },
    { key: 'c', title: 'C', flex: 1 },
  ];
  const override = resolveTableLayout({
    columns: flexColumns,
    widths: { b: 999 },
    flexOverrides: { b: 250 },
    visibility: {},
    selectable: false,
    showIndex: false,
    availableWidth: 500,
  });
  const overrideByKey = new Map(override.items.map((item) => [item.key, item]));
  assert.equal(overrideByKey.get('b')!.width, 250);
  assert.equal(overrideByKey.get('c')!.width, 150);
  assert.equal(override.totalWidth, 500);

  const preview = resolveTableLayout({
    columns: flexColumns,
    widths: {},
    flexOverrides: { b: 250 },
    preview: { key: 'b', width: 300 },
    visibility: {},
    selectable: false,
    showIndex: false,
    availableWidth: 500,
  });
  const previewByKey = new Map(preview.items.map((item) => [item.key, item]));
  assert.equal(previewByKey.get('b')!.width, 300);
  assert.equal(previewByKey.get('c')!.width, 100);
  assert.equal(preview.totalWidth, 500);

  const ignoredPersisted = resolveTableLayout({
    columns: flexColumns,
    widths: { b: 300 },
    visibility: {},
    selectable: false,
    showIndex: false,
    availableWidth: 500,
  });
  const ignoredByKey = new Map(ignoredPersisted.items.map((item) => [item.key, item]));
  assert.equal(ignoredByKey.get('b')!.width, 200);
  assert.equal(ignoredByKey.get('c')!.width, 200);
  assert.equal(ignoredByKey.get('b')!.resizable, true);
});

test('resolveTableLayout flex 冲突兜底、隐藏列、固定偏移与 null 容器宽', () => {
  const conflictColumns: DataTableColumn<Row>[] = [
    { key: 'a', title: 'A', flex: 1, width: 140 },
    { key: 'b', title: 'B', flex: 1, fixed: 'left', minWidth: 90 },
    { key: 'c', title: 'C', flex: 1 },
  ];
  const fallback = resolveTableLayout({
    columns: conflictColumns,
    widths: {},
    visibility: {},
    selectable: false,
    showIndex: false,
    availableWidth: 500,
  });
  const fallbackByKey = new Map(fallback.items.map((item) => [item.key, item]));
  assert.equal(fallbackByKey.get('a')!.width, 140);
  assert.equal(fallbackByKey.get('b')!.width, DEFAULT_COLUMN_WIDTH);
  assert.equal(fallbackByKey.get('b')!.pin, 'left');
  assert.equal(fallbackByKey.get('c')!.width, 500 - 140 - 120);
  assert.equal(fallbackByKey.get('b')!.offset, 0);

  const hidden = resolveTableLayout({
    columns: [
      { key: 'a', title: 'A', width: 100 },
      { key: 'b', title: 'B', flex: 1 },
      { key: 'c', title: 'C', flex: 1 },
    ],
    widths: {},
    visibility: { b: false },
    selectable: false,
    showIndex: false,
    availableWidth: 500,
  });
  assert.equal(hidden.dataColumns.find((item) => item.key === 'c')!.width, 400);
  assert.equal(hidden.totalWidth, 500);

  const nullWidth = resolveTableLayout({
    columns: [
      { key: 'a', title: 'A', width: 100 },
      { key: 'b', title: 'B', flex: 1, minWidth: 130 },
    ],
    widths: {},
    visibility: {},
    selectable: false,
    showIndex: false,
    availableWidth: null,
  });
  assert.equal(nullWidth.totalWidth, 230);

  const withRightFixed = resolveTableLayout({
    columns: [
      { key: 'a', title: 'A', flex: 1 },
      { key: 'b', title: 'B', width: 100, fixed: 'right' },
    ],
    widths: {},
    visibility: {},
    selectable: true,
    showIndex: true,
    availableWidth: 500,
  });
  const rightByKey = new Map(withRightFixed.items.map((item) => [item.key, item]));
  assert.equal(rightByKey.get('a')!.width, 500 - 40 - 60 - 100);
  assert.equal(rightByKey.get('b')!.offset, 0);
  assert.equal(withRightFixed.totalWidth, 500);
  assert.deepEqual(
    withRightFixed.items.map((item) => item.kind),
    ['select', 'index', 'data', 'filler', 'data'],
  );
});

test('resolveTableLayout 无 flex 时 availableWidth 不影响原有结果', () => {
  const base = resolveTableLayout({
    columns,
    widths: {},
    visibility: {},
    selectable: true,
    showIndex: true,
  });
  const sized = resolveTableLayout({
    columns,
    widths: {},
    visibility: {},
    selectable: true,
    showIndex: true,
    availableWidth: 5000,
  });
  assert.deepEqual(
    sized.items.map((item) => [item.key, item.width]),
    base.items.map((item) => [item.key, item.width]),
  );
  assert.equal(sized.totalWidth, base.totalWidth);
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
