// 品牌编辑契约（差量提交）：这三个断言就是服务端「空 patch 不落库」的前置条件，
// 删掉 refine 或把 name 改回必填，这里必红——避免「三字段全空」被当成一次成功的保存。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BatchStatusResultSchema } from '../core/batch-result.js';
import { BRAND_STATUS, BrandSaveSchema, BrandUpdateSchema } from '../dictionaries/brand.js';

test('BrandUpdateSchema：三字段全缺省（只有 id+version）必须拒绝', () => {
  const r = BrandUpdateSchema.safeParse({ id: '1', version: 0 });
  assert.equal(r.success, false);
  assert.equal(r.error?.issues[0]?.message, '至少要提交一个要改动的字段');
  assert.deepEqual(r.error?.issues[0]?.path, ['name']);
});

test('BrandUpdateSchema：只带任一字段即可通过（差量提交的三条腿）', () => {
  const patches = [{ name: '正泰' }, { status: BRAND_STATUS.DISABLED }, { remark: null }, { remark: '新备注' }];
  for (const patch of patches) {
    const r = BrandUpdateSchema.safeParse({ id: '1', version: 0, ...patch });
    assert.equal(r.success, true, `应通过：${JSON.stringify(patch)}`);
  }
});

test('BrandUpdateSchema：version 仍必填（缺令牌 = 退回后写覆盖，契约层不放行）', () => {
  const r = BrandUpdateSchema.safeParse({ id: '1', name: '正泰' });
  assert.equal(r.success, false);
  assert.deepEqual(r.error?.issues[0]?.path, ['version']);
});

test('BrandSaveSchema（新建）仍要求 name；新建带 status 会被拒收（strict）', () => {
  assert.equal(BrandSaveSchema.safeParse({ remark: '只给备注' }).success, false);
  const r = BrandSaveSchema.safeParse({ name: '正泰', status: BRAND_STATUS.DISABLED });
  assert.ok(!r.success);
  assert.ok(r.error.issues.some((i) => i.code === 'unrecognized_keys' && i.keys.includes('status')));
});

test('BatchStatusResultSchema（品牌批量启停响应）：skipped 只说 already/missing 两种原因，别的值不放行', () => {
  const ok = BatchStatusResultSchema.safeParse({
    updated: 2,
    skipped: [
      { id: '3', reason: 'already' },
      { id: '4', reason: 'missing' },
    ],
  });
  assert.equal(ok.success, true);
  // 原因写错（比如手滑成 'deleted'）时不能被静默收下：前端要据此决定是否提示刷新
  const bad = BatchStatusResultSchema.safeParse({
    updated: 0,
    skipped: [{ id: '3', reason: 'deleted' }],
  });
  assert.equal(bad.success, false);
});
