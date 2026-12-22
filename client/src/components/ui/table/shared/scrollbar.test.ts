import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MIN_SCROLLBAR_THUMB,
  resolveScrollEdges,
  scrollForThumbOffset,
  scrollThumbGeometry,
  thumbOffsetForPointer,
} from './scrollbar';

test('scrollThumbGeometry 无溢出/零尺寸隐藏', () => {
  assert.deepEqual(
    scrollThumbGeometry({ viewport: 200, content: 200, offset: 0, track: 200 }),
    {
      visible: false,
      size: 0,
      offset: 0,
    },
  );
  assert.deepEqual(scrollThumbGeometry({ viewport: 0, content: 500, offset: 0, track: 0 }), {
    visible: false,
    size: 0,
    offset: 0,
  });
  assert.deepEqual(scrollThumbGeometry({ viewport: 200, content: 201, offset: 0, track: 200 }), {
    visible: false,
    size: 0,
    offset: 0,
  });
});

test('scrollThumbGeometry 比例、最小拇指与最大拇指', () => {
  const half = scrollThumbGeometry({ viewport: 200, content: 400, offset: 100, track: 200 });
  assert.equal(half.visible, true);
  assert.equal(half.size, 100);
  assert.equal(half.offset, 50);

  const huge = scrollThumbGeometry({ viewport: 100, content: 10000, offset: 0, track: 300 });
  assert.equal(huge.size, MIN_SCROLLBAR_THUMB);
  assert.equal(huge.offset, 0);

  const shortTrack = scrollThumbGeometry({
    viewport: 100,
    content: 10000,
    offset: 0,
    track: 12,
  });
  assert.equal(shortTrack.size, 12);

  const atEnd = scrollThumbGeometry({ viewport: 100, content: 300, offset: 999, track: 200 });
  assert.equal(atEnd.size, 200 / 3);
  assert.equal(atEnd.offset, 200 - 200 / 3);
  const negative = scrollThumbGeometry({
    viewport: 100,
    content: 300,
    offset: -5,
    track: 200,
  });
  assert.equal(negative.offset, 0);
});

test('scrollForThumbOffset 与 thumbOffsetForPointer 互逆并钳制边界', () => {
  const input = { viewport: 100, content: 300, offset: 0, track: 200 };
  const thumb = scrollThumbGeometry(input);
  const travel = input.track - thumb.size;
  assert.equal(scrollForThumbOffset(input, 0), 0);
  assert.equal(scrollForThumbOffset(input, travel), 200);
  assert.equal(scrollForThumbOffset(input, -20), 0);
  assert.equal(scrollForThumbOffset(input, travel + 20), 200);
  assert.equal(scrollForThumbOffset(input, travel / 2), 100);
  assert.equal(thumbOffsetForPointer(input, 0), 0);
  assert.equal(thumbOffsetForPointer(input, 25), 0);
  assert.equal(thumbOffsetForPointer(input, 100), travel / 2);
  assert.equal(thumbOffsetForPointer(input, 999), travel);
  assert.equal(
    scrollForThumbOffset({ viewport: 300, content: 300, offset: 0, track: 200 }, 50),
    0,
  );
});

test('resolveScrollEdges 与滚动条共用 1px 有效溢出阈值', () => {
  assert.deepEqual(resolveScrollEdges({ offset: 0, viewport: 200, content: 200 }), {
    scrolled: false,
    atEnd: true,
  });
  assert.deepEqual(resolveScrollEdges({ offset: 0.8, viewport: 1258, content: 1259 }), {
    scrolled: false,
    atEnd: true,
  });
  assert.deepEqual(resolveScrollEdges({ offset: 0, viewport: 200, content: 500 }), {
    scrolled: false,
    atEnd: false,
  });
  assert.deepEqual(resolveScrollEdges({ offset: 100, viewport: 200, content: 500 }), {
    scrolled: true,
    atEnd: false,
  });
  assert.deepEqual(resolveScrollEdges({ offset: 299, viewport: 200, content: 500 }), {
    scrolled: true,
    atEnd: true,
  });
});
