import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { z } from 'zod';
import {
  idField,
  optionalIdField,
  nullableIdField,
  versionField,
  optionalVersionField,
  ID_MAX,
} from '../core/number-field.js';
import { BrandIdSchema, BrandUpdateSchema } from '../master-data/brand.js';
import { UnitUpdateSchema } from '../master-data/unit.js';
import { CategorySaveSchema, CategorySortSchema, CategoryUpdateSchema } from '../master-data/category.js';

// 取指定路径上第一条 issue 的 message；路径不存在直接失败，避免"改坏了但测试没红"
function messageAt<T>(result: z.ZodSafeParseResult<T>, path: (string | number)[]): string {
  if (result.success) assert.fail('样例应校验失败');
  const issue = result.error.issues.find(
    (i) => i.path.length === path.length && i.path.every((seg, idx) => seg === path[idx]),
  );
  assert.ok(issue, `未命中路径 ${path.join('.')}，实际：${JSON.stringify(result.error.issues.map((i) => i.path))}`);
  return issue.message;
}

test('idField：正整数 + 安全上限', () => {
  assert.equal(idField().safeParse(1).success, true);
  assert.equal(idField().safeParse(ID_MAX).success, true);
  assert.equal(messageAt(idField().safeParse(0), []), 'ID 须为正整数');
  assert.equal(messageAt(idField().safeParse(-1), []), 'ID 须为正整数');
  assert.equal(messageAt(idField().safeParse(1.5), []), 'ID 须为整数');
  assert.equal(messageAt(idField().safeParse(ID_MAX + 1), []), 'ID 超出安全范围');
  assert.equal(messageAt(idField().safeParse('x'), []), 'ID 须为数字');
});

test('versionField：非负整数 + 安全上限', () => {
  assert.equal(versionField().safeParse(0).success, true);
  assert.equal(versionField().safeParse(7).success, true);
  assert.equal(messageAt(versionField().safeParse(-1), []), '版本号不能为负');
  assert.equal(messageAt(versionField().safeParse(1.5), []), '版本号须为整数');
  assert.equal(messageAt(versionField().safeParse(ID_MAX + 1), []), '版本号超出安全范围');
});

test('optional / nullable 变体', () => {
  assert.equal(optionalIdField().safeParse(undefined).success, true);
  assert.equal(optionalIdField().safeParse(1).success, true);
  assert.equal(messageAt(optionalIdField().safeParse(0), []), 'ID 须为正整数');
  assert.equal(nullableIdField().safeParse(null).success, true);
  assert.equal(nullableIdField().safeParse(3).success, true);
  assert.equal(messageAt(nullableIdField().safeParse(0), []), 'ID 须为正整数');
  assert.equal(optionalVersionField().safeParse(undefined).success, true);
  assert.equal(optionalVersionField().safeParse(0).success, true);
  assert.equal(messageAt(optionalVersionField().safeParse(-1), []), '版本号不能为负');
});

test('品牌/单位/分类：id 与 version 约束一致生效（回归参差）', () => {
  assert.equal(messageAt(BrandUpdateSchema.safeParse({ id: 0, name: '甲', version: 0 }), ['id']), 'ID 须为正整数');
  assert.equal(
    messageAt(BrandUpdateSchema.safeParse({ id: 1, name: '甲', version: -1 }), ['version']),
    '版本号不能为负',
  );
  assert.equal(BrandUpdateSchema.safeParse({ id: 1, name: '甲', version: 0 }).success, true);
  assert.equal(messageAt(BrandIdSchema.safeParse({ id: 0 }), ['id']), 'ID 须为正整数');
  assert.equal(messageAt(UnitUpdateSchema.safeParse({ id: 0, name: '件' }), ['id']), 'ID 须为正整数');
  assert.equal(
    messageAt(CategoryUpdateSchema.safeParse({ id: 0, name: '类', parentId: null }), ['id']),
    'ID 须为正整数',
  );
  assert.equal(messageAt(CategorySaveSchema.safeParse({ name: '类', parentId: -1 }), ['parentId']), 'ID 须为正整数');
  assert.equal(messageAt(CategorySortSchema.safeParse({ parentId: null, ids: [0] }), ['ids', 0]), 'ID 须为正整数');
});
