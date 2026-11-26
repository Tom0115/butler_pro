import assert from 'node:assert/strict';
import { test } from 'node:test';
import { UNIT_STATUS, UNIT_UPDATE_FIELDS } from '@butler/api-contracts';
import { buildUnitPatch, type UnitBaseline } from './unit-patch.js';

const baseline: UnitBaseline = { name: '瓶', status: UNIT_STATUS.ENABLED };

test('两个字段都没动 → changed=false（不发写请求，不涨版本）', () => {
  const r = buildUnitPatch(baseline, { name: '瓶', status: UNIT_STATUS.ENABLED });
  assert.equal(r.changed, false);
  assert.deepEqual(r.patch, {});
});

test('只改名 → 只带 name（不带 status，避免用旧值覆盖他人字段）', () => {
  const r = buildUnitPatch(baseline, { name: '罐', status: UNIT_STATUS.ENABLED });
  assert.deepEqual(r.patch, { name: '罐' });
  assert.equal(r.changed, true);
});

test('只改状态 → 只带 status（行内启停与弹窗保存同一条通道）', () => {
  const r = buildUnitPatch(baseline, { name: '瓶', status: UNIT_STATUS.DISABLED });
  assert.deepEqual(r.patch, { status: UNIT_STATUS.DISABLED });
});

test('改名带首尾空格 → 按 trim 后比较，纯空格不算改名', () => {
  assert.equal(buildUnitPatch(baseline, { name: '  瓶  ', status: UNIT_STATUS.ENABLED }).changed, false);
  assert.deepEqual(buildUnitPatch(baseline, { name: '  罐 ', status: UNIT_STATUS.ENABLED }).patch, { name: '罐' });
});

test('多字段同时改 → 都带上（差量不是只带一个）', () => {
  const r = buildUnitPatch(baseline, { name: '罐', status: UNIT_STATUS.DISABLED });
  assert.deepEqual(r.patch, { name: '罐', status: UNIT_STATUS.DISABLED });
});

test('UNIT_UPDATE_FIELDS 钉死为两个可编辑字段（契约漂移即红）', () => {
  assert.deepEqual([...UNIT_UPDATE_FIELDS].sort(), ['name', 'status']);
});
