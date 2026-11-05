// 品牌编辑契约（差量提交）：这三个断言就是服务端「空 patch 不落库」的前置条件，
// 删掉 refine 或把 name 改回必填，这里必红——避免「三字段全空」被当成一次成功的保存。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BRAND_STATUS, BrandSaveSchema, BrandUpdateSchema } from '../master-data/brand.js';

test('BrandUpdateSchema：三字段全缺省（只有 id+version）必须拒绝', () => {
  const r = BrandUpdateSchema.safeParse({ id: 1, version: 0 });
  assert.equal(r.success, false);
  assert.equal(r.error?.issues[0]?.message, '至少要提交一个要改动的字段');
  assert.deepEqual(r.error?.issues[0]?.path, ['name']);
});

test('BrandUpdateSchema：只带任一字段即可通过（差量提交的三条腿）', () => {
  const patches = [{ name: '正泰' }, { status: BRAND_STATUS.DISABLED }, { remark: null }, { remark: '新备注' }];
  for (const patch of patches) {
    const r = BrandUpdateSchema.safeParse({ id: 1, version: 0, ...patch });
    assert.equal(r.success, true, `应通过：${JSON.stringify(patch)}`);
  }
});

test('BrandUpdateSchema：version 仍必填（缺令牌 = 退回后写覆盖，契约层不放行）', () => {
  const r = BrandUpdateSchema.safeParse({ id: 1, name: '正泰' });
  assert.equal(r.success, false);
  assert.deepEqual(r.error?.issues[0]?.path, ['version']);
});

test('BrandSaveSchema（新建）仍要求 name，且不接受 status', () => {
  assert.equal(BrandSaveSchema.safeParse({ remark: '只给备注' }).success, false);
  const r = BrandSaveSchema.safeParse({ name: '正泰', status: BRAND_STATUS.DISABLED });
  assert.equal(r.success, true);
  assert.equal('status' in (r.data as object), false);
});
