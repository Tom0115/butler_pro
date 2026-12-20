import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MIN_COLUMN_WIDTH,
  buildColumnGeometry,
  fillerAfterKeyOf,
  isPinnedEdge,
  parsePxWidth,
  resolveColumnWidth,
  stickyOffsetsOf,
} from './column-geometry';

test('resolveColumnWidth 覆盖/锁定/基线/弹性 优先级', () => {
  assert.deepEqual(resolveColumnWidth({ width: 120 }, 150, 90, true), {
    css: '150px',
    px: 150,
    elastic: false,
  });
  assert.deepEqual(resolveColumnWidth({ width: 120, lockWidth: true }, undefined, 90, true), {
    css: '120px',
    px: 120,
    elastic: false,
  });
  assert.deepEqual(resolveColumnWidth({ width: 120 }, undefined, 90, true), {
    css: '90px',
    px: 90,
    elastic: false,
  });
  assert.deepEqual(resolveColumnWidth({ width: 120 }, undefined, 90, false), {
    css: '120px',
    px: 120,
    elastic: false,
  });
  assert.deepEqual(resolveColumnWidth({ width: 120 }, undefined, undefined, true), {
    css: '120px',
    px: 120,
    elastic: false,
  });
  assert.deepEqual(resolveColumnWidth({ width: '15%' }, undefined, undefined, true), {
    css: '15%',
    px: null,
    elastic: false,
  });
  assert.deepEqual(resolveColumnWidth({ width: '88px' }, undefined, undefined, true), {
    css: '88px',
    px: 88,
    elastic: false,
  });
  assert.deepEqual(resolveColumnWidth({}, undefined, undefined, true), {
    css: undefined,
    px: null,
    elastic: true,
  });
  assert.deepEqual(resolveColumnWidth({ width: '' }, undefined, undefined, true), {
    css: undefined,
    px: null,
    elastic: true,
  });
});

test('parsePxWidth 只认像素后缀', () => {
  assert.equal(parsePxWidth('120px'), 120);
  assert.equal(parsePxWidth(' 12.5PX '), 12.5);
  assert.equal(parsePxWidth('15%'), null);
  assert.equal(parsePxWidth(undefined), null);
});

test('stickyOffsetsOf 左右固定列累计与 lead 偏移', () => {
  const offsets = stickyOffsetsOf(
    [
      { key: 'l1', pin: 'left', widthPx: 100 },
      { key: 'c', pin: null, widthPx: 200 },
      { key: 'l2', pin: 'left', widthPx: 80 },
      { key: 'r1', pin: 'right', widthPx: 70 },
      { key: 'r2', pin: 'right', widthPx: 60 },
    ],
    88,
  );
  assert.deepEqual(offsets.get('l1'), { side: 'left', px: 88 });
  assert.deepEqual(offsets.get('l2'), { side: 'left', px: 188 });
  assert.deepEqual(offsets.get('r1'), { side: 'right', px: 60 });
  assert.deepEqual(offsets.get('r2'), { side: 'right', px: 0 });
  assert.equal(offsets.has('c'), false);
});

test('buildColumnGeometry 固定列缺宽回退并记问题、固定列宽度进入偏移', () => {
  const geometry = buildColumnGeometry({
    columns: [
      { key: 'a', fixed: 'left' },
      { key: 'b', width: 120, fixed: 'left' },
      { key: 'c' },
      { key: 'd', width: '15%', fixed: 'right' },
    ],
    persistedWidths: {},
    baselines: {},
    allowBaseline: false,
    pinOf: (key) => (key === 'a' || key === 'b' ? 'left' : key === 'd' ? 'right' : null),
    leadWidthPx: 40,
  });
  assert.equal(geometry.byKey.get('a')?.cssWidth, `${MIN_COLUMN_WIDTH}px`);
  assert.equal(geometry.byKey.get('a')?.pxWidth, MIN_COLUMN_WIDTH);
  assert.equal(geometry.byKey.get('a')?.invalidPinnedWidth, true);
  assert.equal(geometry.issues.length, 2);
  assert.equal(
    geometry.issues.some((issue) => issue.includes('"a"')),
    true,
  );
  assert.equal(
    geometry.issues.some((issue) => issue.includes('"d"')),
    true,
  );
  assert.equal(geometry.byKey.get('d')?.cssWidth, `${MIN_COLUMN_WIDTH}px`);
  assert.deepEqual(geometry.stickyOffsets.get('a'), { side: 'left', px: 40 });
  assert.deepEqual(geometry.stickyOffsets.get('b'), {
    side: 'left',
    px: 40 + MIN_COLUMN_WIDTH,
  });
  assert.deepEqual(geometry.stickyOffsets.get('d'), { side: 'right', px: 0 });
  assert.equal(geometry.byKey.get('c')?.elastic, true);
  assert.equal(geometry.elasticInDom, true);
  assert.equal(geometry.fillerAfterKey, 'c');
});

test('buildColumnGeometry 拖拽期 liveWidths 驱动同一偏移结果', () => {
  const input = {
    columns: [
      { key: 'a', width: 100 },
      { key: 'b', width: 120 },
      { key: 'r', width: 80 },
    ],
    persistedWidths: {},
    pinOf: (key: string) =>
      key === 'a' ? ('left' as const) : key === 'r' ? ('right' as const) : null,
    leadWidthPx: 40,
  };
  const live = new Map([
    ['a', 160],
    ['b', 120],
    ['r', 80],
  ]);
  const dragged = buildColumnGeometry({ ...input, liveWidths: live });
  const committed = buildColumnGeometry({ ...input, persistedWidths: { a: 160 } });
  assert.deepEqual(dragged.stickyOffsets.get('r'), committed.stickyOffsets.get('r'));
  assert.equal(dragged.byKey.get('a')?.pxWidth, 160);
  assert.equal(committed.byKey.get('a')?.pxWidth, 160);
});

test('fillerAfterKeyOf 与 isPinnedEdge', () => {
  const cols = [{ key: 'a' }, { key: 'b' }, { key: 'c' }, { key: 'd' }];
  const pinOf = (key: string) =>
    key === 'a' ? ('left' as const) : key === 'd' ? ('right' as const) : null;
  assert.equal(fillerAfterKeyOf(cols, pinOf), 'c');
  assert.equal(isPinnedEdge(cols, pinOf, 'a', 'left'), true);
  assert.equal(isPinnedEdge(cols, pinOf, 'd', 'right'), true);
  assert.equal(isPinnedEdge(cols, pinOf, 'b', 'left'), false);
  assert.equal(
    fillerAfterKeyOf([{ key: 'a' }, { key: 'b' }], () => null),
    'b',
  );
});
