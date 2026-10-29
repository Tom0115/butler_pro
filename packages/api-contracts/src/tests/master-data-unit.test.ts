// 单位档案契约单测（随 pnpm test:packages）：锁住 2026-10-29 与品牌对齐的三条口径——
// 1. 新建不接受 status（此前 create/update 共用 save schema，传了会被服务层静默丢弃）；
// 2. 编辑必须带 version（乐观锁令牌，缺了就退回"后写盖前写"）；
// 3. 删除的 version 可选（兼容非 UI 调用方），但带了就要走 CAS。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ERR } from '../core/errors.js';
import {
  UnitCreateSchema,
  UnitDtoSchema,
  UnitIdSchema,
  UnitUpdateSchema,
} from '../master-data/unit.js';

test('UnitCreateSchema：只声明 name，多传的 status 被 strip 掉（全仓无 .strict()）', () => {
  const r = UnitCreateSchema.safeParse({ name: '件', status: 'disabled' });
  assert.equal(r.success, true);
  assert.deepEqual(r.data, { name: '件' });
  assert.equal('status' in (r.data as object), false);
});

test('UnitCreateSchema：name 仍走统一名称字段（trim + 限长 20）', () => {
  assert.deepEqual(UnitCreateSchema.safeParse({ name: '  件  ' }).data, { name: '件' });
  assert.equal(UnitCreateSchema.safeParse({ name: ''.padEnd(21, '字') }).success, false);
});

test('UnitUpdateSchema：缺 version 直接拒（乐观锁令牌必填）', () => {
  const r = UnitUpdateSchema.safeParse({ id: 1, name: '件' });
  assert.equal(r.success, false);
  assert.equal(r.error?.issues.some((i) => i.path[0] === 'version'), true);
  // 补齐 version 后同一 body 通过（证明上一条拒的就是 version，不是别的字段）
  assert.equal(UnitUpdateSchema.safeParse({ id: 1, name: '件', version: 0 }).success, true);
});

test('UnitUpdateSchema：status 可选，负 version 拒绝', () => {
  assert.equal(UnitUpdateSchema.safeParse({ id: 1, name: '件', version: 0, status: 'disabled' }).success, true);
  assert.equal(UnitUpdateSchema.safeParse({ id: 1, name: '件', version: -1 }).success, false);
});

test('UnitIdSchema：version 可选（不带 = 无条件删除），带了不得为负', () => {
  assert.equal(UnitIdSchema.safeParse({ id: 1 }).success, true);
  assert.equal(UnitIdSchema.safeParse({ id: 1, version: 0 }).success, true);
  assert.equal(UnitIdSchema.safeParse({ id: 1, version: -1 }).success, false);
});

test('UnitDtoSchema：version 是必读字段（列表/详情都要回传）', () => {
  assert.equal('version' in UnitDtoSchema.shape, true);
  const base = { id: 1, name: '件', status: 'enabled', createdAt: '2026-10-29 10:00:00' };
  assert.equal(UnitDtoSchema.safeParse(base).success, false);
  assert.equal(UnitDtoSchema.safeParse({ ...base, version: 0 }).success, true);
});

test('单位版本冲突错误码：叶子值扁平、PRODUCT 域前缀', () => {
  assert.equal(ERR.PRODUCT.UNIT_VERSION_CONFLICT, 'PRODUCT_UNIT_VERSION_CONFLICT');
});
