import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BRAND_STATUS, BRAND_UPDATE_FIELDS } from '@butler/api-contracts';
import { buildBrandPatch, type BrandBaseline } from './brand-patch.js';

const baseline: BrandBaseline = { name: '正泰电工', remark: null, status: BRAND_STATUS.ENABLED };

test('三个字段都没动 → changed=false（不发写请求，不涨版本）', () => {
  const r = buildBrandPatch(baseline, { name: '正泰电工', remark: '', status: BRAND_STATUS.ENABLED });
  assert.equal(r.changed, false);
  assert.deepEqual(r.patch, {});
});

test('只改名 → 只带 name（不带 remark/status，避免用旧值覆盖他人字段）', () => {
  const r = buildBrandPatch(baseline, { name: '正泰电器', remark: '', status: BRAND_STATUS.ENABLED });
  assert.deepEqual(r.patch, { name: '正泰电器' });
  assert.equal(r.changed, true);
});

test('只改状态 → 只带 status（行内启停与弹窗保存同一条通道）', () => {
  const r = buildBrandPatch(baseline, {
    name: '正泰电工',
    remark: '',
    status: BRAND_STATUS.DISABLED,
  });
  assert.deepEqual(r.patch, { status: BRAND_STATUS.DISABLED });
});

test('备注：空串 = 清空（null），空格串也归一成清空', () => {
  const withRemark: BrandBaseline = { ...baseline, remark: '老备注' };
  assert.deepEqual(buildBrandPatch(withRemark, { name: '正泰电工', remark: '', status: BRAND_STATUS.ENABLED }).patch, { remark: null });
  assert.deepEqual(buildBrandPatch(withRemark, { name: '正泰电工', remark: '   ', status: BRAND_STATUS.ENABLED }).patch, { remark: null });
  // 原本就是 null：填了空串不算改动
  assert.equal(buildBrandPatch(baseline, { name: '正泰电工', remark: '', status: BRAND_STATUS.ENABLED }).changed, false);
});

test('改名带首尾空格 → 按 trim 后比较，纯空格不算改名', () => {
  assert.equal(buildBrandPatch(baseline, { name: '  正泰电工  ', remark: '', status: BRAND_STATUS.ENABLED }).changed, false);
  assert.deepEqual(buildBrandPatch(baseline, { name: '  正泰电器 ', remark: '', status: BRAND_STATUS.ENABLED }).patch, { name: '正泰电器' });
});

test('多字段同时改 → 都带上（差量不是只带一个）', () => {
  const r = buildBrandPatch(baseline, { name: '正泰电器', remark: '新备注', status: BRAND_STATUS.DISABLED });
  assert.deepEqual(r.patch, { name: '正泰电器', remark: '新备注', status: BRAND_STATUS.DISABLED });
});

test('BRAND_UPDATE_FIELDS 钉死为三个可编辑字段（契约漂移即红）', () => {
  assert.deepEqual([...BRAND_UPDATE_FIELDS].sort(), ['name', 'remark', 'status']);
});
