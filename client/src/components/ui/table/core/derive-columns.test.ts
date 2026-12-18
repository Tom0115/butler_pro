import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  effectiveOrder,
  effectiveVisibleKeys,
  effectiveWidthOf,
  panelLayoutEqual,
  partitionKeys,
  renderSequence,
} from './derive-columns';

test('effectiveOrder 持久序优先、新列按声明序追加、未知键丢弃', () => {
  assert.deepEqual(effectiveOrder(['a', 'b', 'c'], ['c', 'a', 'b']), ['c', 'a', 'b']);
  assert.deepEqual(effectiveOrder(['a', 'b', 'c', 'd'], ['c', 'a']), ['c', 'a', 'b', 'd']);
  assert.deepEqual(effectiveOrder(['a', 'b'], ['x', 'b', 'ghost']), ['b', 'a']);
  assert.deepEqual(effectiveOrder(['a', 'b'], []), ['a', 'b']);
});

test('effectiveVisibleKeys 恒显列压过偏好、defaultHidden 缺省隐', () => {
  const columns = [
    { key: 'a' },
    { key: 'lock', hideable: false },
    { key: 'tax', defaultHidden: true },
    { key: 'b' },
  ];
  assert.deepEqual(effectiveVisibleKeys(columns, {}), new Set(['a', 'lock', 'b']));
  assert.deepEqual(effectiveVisibleKeys(columns, { a: false, tax: true }), new Set(['lock', 'tax', 'b']));
  assert.deepEqual(effectiveVisibleKeys(columns, { lock: false }), new Set(['a', 'lock', 'b']));
  assert.deepEqual(effectiveVisibleKeys(columns, { a: false, b: false, tax: false }), new Set(['lock']));
});

test('partitionKeys 固定区过滤未知键、中心区保序', () => {
  const layout = partitionKeys(['a', 'b', 'c', 'd'], { left: ['a', 'ghost'], right: ['d'] });
  assert.deepEqual(layout, { left: ['a'], center: ['b', 'c'], right: ['d'] });
  assert.deepEqual(renderSequence(layout), ['a', 'b', 'c', 'd']);
});

test('effectiveWidthOf 渲染宽度链', () => {
  assert.equal(effectiveWidthOf({ width: 120 }, 150, 90), 150);
  assert.equal(effectiveWidthOf({ width: 120, lockWidth: true }, undefined, 90), 120);
  assert.equal(effectiveWidthOf({ width: 120 }, undefined, 90), 90);
  assert.equal(effectiveWidthOf({ width: 120 }, undefined, undefined), 120);
  assert.equal(effectiveWidthOf({ width: '15%' }, undefined, undefined), null);
  assert.equal(effectiveWidthOf({}, undefined, undefined), null);
});

test('panelLayoutEqual', () => {
  const a = { left: ['x'], center: ['a', 'b'], right: [] };
  assert.equal(panelLayoutEqual(a, { left: ['x'], center: ['a', 'b'], right: [] }), true);
  assert.equal(panelLayoutEqual(a, { left: [], center: ['x', 'a', 'b'], right: [] }), false);
});
