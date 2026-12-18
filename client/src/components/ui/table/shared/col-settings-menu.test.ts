import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isMovable, moveByStep, rowMenuOptions } from './col-settings-menu';
import type { PanelColumn } from './col-settings-types';

function col(key: string, movable?: boolean, pinned: PanelColumn['pinned'] = false): PanelColumn {
  return { col: { key, title: key, movable }, pinned };
}

test('isMovable 位置墙', () => {
  assert.equal(isMovable(col('a')), true);
  assert.equal(isMovable(col('b', false)), false);
});

test('rowMenuOptions 固定禁用态与 canPin 同口径', () => {
  const list = [col('a'), col('b'), col('c')];
  const canPin = () => false;
  const menu = rowMenuOptions(col('b'), list, { pinEnabled: true, canPin });
  const byKey = new Map(menu.map((o) => [o.key, o]));
  assert.equal(byKey.get('up')?.disabled, false);
  assert.equal(byKey.get('down')?.disabled, false);
  assert.equal(byKey.get('left')?.disabled, true);
  assert.equal(byKey.get('right')?.disabled, true);
  assert.equal(byKey.get('none')?.disabled, true);
});

test('rowMenuOptions 墙列挤动禁用', () => {
  const list = [col('a'), col('b', false), col('c')];
  const menuOfC = rowMenuOptions(col('c'), list, { pinEnabled: false, canPin: () => true });
  const byKey = new Map(menuOfC.map((o) => [o.key, o]));
  assert.equal(byKey.get('up')?.disabled, true);
  const menuOfA = rowMenuOptions(col('a'), list, { pinEnabled: false, canPin: () => true });
  assert.equal(new Map(menuOfA.map((o) => [o.key, o])).get('down')?.disabled, true);
});

test('rowMenuOptions pin 关闭只剩移动与自适应', () => {
  const menu = rowMenuOptions(col('a'), [col('a')], { pinEnabled: false, canPin: () => true });
  assert.deepEqual(
    menu.filter((o) => o.type !== 'divider').map((o) => o.key),
    ['up', 'down', 'autosize'],
  );
});

test('moveByStep 区内调序与越界 null', () => {
  const list = [col('a'), col('b'), col('c')];
  assert.deepEqual(moveByStep(list, 'b', 'up')?.map((c) => c.col.key), ['b', 'a', 'c']);
  assert.deepEqual(moveByStep(list, 'b', 'down')?.map((c) => c.col.key), ['a', 'c', 'b']);
  assert.equal(moveByStep(list, 'a', 'up'), null);
  assert.equal(moveByStep(list, 'c', 'down'), null);
  assert.equal(moveByStep(list, 'ghost', 'up'), null);
});
