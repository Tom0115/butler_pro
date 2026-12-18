import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layoutOf, sameLayout, splitZones } from './col-settings-zones';
import type { PanelColumn } from './col-settings-types';

function col(key: string, pinned: PanelColumn['pinned'] = false): PanelColumn {
  return { col: { key, title: key }, pinned };
}

test('splitZones 按 pinned 三分桶且桶内保序', () => {
  const cols = [col('a'), col('b', 'left'), col('c'), col('d', 'right'), col('e', 'left')];
  const result = splitZones(cols);
  assert.deepEqual(result.lists.left.map((c) => c.col.key), ['b', 'e']);
  assert.deepEqual(result.lists.center.map((c) => c.col.key), ['a', 'c']);
  assert.deepEqual(result.lists.right.map((c) => c.col.key), ['d']);
  assert.deepEqual(result.layout, { left: ['b', 'e'], center: ['a', 'c'], right: ['d'] });
});

test('layoutOf 按分区数组位置取 keys', () => {
  const zones = { left: [col('x')], center: [col('y'), col('z')], right: [] };
  assert.deepEqual(layoutOf(zones), { left: ['x'], center: ['y', 'z'], right: [] });
});

test('sameLayout key 序判等', () => {
  assert.equal(sameLayout({ left: ['a'], center: ['b', 'c'], right: [] }, { left: ['a'], center: ['b', 'c'], right: [] }), true);
  assert.equal(sameLayout({ left: [], center: ['a', 'bc'], right: [] }, { left: [], center: ['ab', 'c'], right: [] }), false);
  assert.equal(sameLayout({ left: ['a'], center: [], right: [] }, { left: [], center: ['a'], right: [] }), false);
});
