import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { z } from 'zod';
import {
  idField,
  optionalIdField,
  nullableIdField,
  versionField,
  idListField,
  countField,
  ID_MAX,
  isWireIdShape,
} from '../core/number-field.js';
import { BrandIdSchema, BrandUpdateSchema } from '../dictionaries/brand.js';
import { UnitBatchIdsSchema, UnitUpdateSchema } from '../dictionaries/unit.js';
import { CategorySaveSchema, CategoryUpdateSchema } from '../dictionaries/category.js';

// 取指定路径上第一条 issue 的 message；路径不存在直接失败，避免"改坏了但测试没红"
function messageAt<T>(result: z.ZodSafeParseResult<T>, path: (string | number)[]): string {
  if (result.success) assert.fail('样例应校验失败');
  const issue = result.error.issues.find(
    (i) => i.path.length === path.length && i.path.every((seg, idx) => seg === path[idx]),
  );
  assert.ok(issue, `未命中路径 ${path.join('.')}，实际：${JSON.stringify(result.error.issues.map((i) => i.path))}`);
  return issue.message;
}

test('idField：规范十进制字符串 + bigint 上限', () => {
  assert.equal(idField().safeParse('1').success, true);
  assert.equal(idField().safeParse('9223372036854775807').success, true);
  assert.equal(idField().safeParse('9007199254740993').success, true);
  assert.equal(messageAt(idField().safeParse(1), []), 'ID 格式不正确');
  assert.equal(messageAt(idField().safeParse(1.5), []), 'ID 格式不正确');
  assert.equal(messageAt(idField().safeParse('0'), []), 'ID 格式不正确');
  assert.equal(messageAt(idField().safeParse('-1'), []), 'ID 格式不正确');
  assert.equal(messageAt(idField().safeParse('01'), []), 'ID 格式不正确');
  assert.equal(messageAt(idField().safeParse('1.5'), []), 'ID 格式不正确');
  assert.equal(messageAt(idField().safeParse(''), []), 'ID 格式不正确');
  assert.equal(messageAt(idField().safeParse('x'), []), 'ID 格式不正确');
  assert.equal(messageAt(idField().safeParse('9223372036854775808'), []), 'ID 超出范围');
});

test('isWireIdShape：字形门谓词直测（范围门独立于本谓词）', () => {
  assert.equal(isWireIdShape('1'), true);
  assert.equal(isWireIdShape('9223372036854775807'), true);
  assert.equal(isWireIdShape('9999999999999999999'), true);
  for (const bad of ['', '0', '01', '+1', '-1', ' 1', '1 ', '1.0', '1e3', 'x']) {
    assert.equal(isWireIdShape(bad), false, bad);
  }
});

test('versionField：非负整数 + 安全上限', () => {
  assert.equal(versionField().safeParse(0).success, true);
  assert.equal(versionField().safeParse(7).success, true);
  assert.equal(versionField().safeParse(ID_MAX).success, true);
  assert.equal(messageAt(versionField().safeParse(-1), []), '版本号不能为负');
  assert.equal(messageAt(versionField().safeParse(1.5), []), '版本号须为整数');
  assert.equal(messageAt(versionField().safeParse(ID_MAX + 1), []), '版本号超出安全范围');
  assert.equal(messageAt(versionField().safeParse(NaN), []), '版本号须为数字');
  assert.equal(messageAt(versionField().safeParse(Infinity), []), '版本号须为数字');
});

test('optional / nullable 变体', () => {
  assert.equal(optionalIdField().safeParse(undefined).success, true);
  assert.equal(optionalIdField().safeParse('1').success, true);
  assert.equal(messageAt(optionalIdField().safeParse('0'), []), 'ID 格式不正确');
  assert.equal(nullableIdField().safeParse(null).success, true);
  assert.equal(nullableIdField().safeParse('3').success, true);
  assert.equal(messageAt(nullableIdField().safeParse('0'), []), 'ID 格式不正确');
});

test('optional / nullable 变体：message 覆盖透传，范围门不漏', () => {
  assert.equal(optionalIdField({ message: '请选择客户' }).safeParse(undefined).success, true);
  assert.equal(messageAt(optionalIdField({ message: '请选择客户' }).safeParse('0'), []), '请选择客户');
  assert.equal(nullableIdField({ message: '请选择上级分类' }).safeParse(null).success, true);
  assert.equal(
    messageAt(nullableIdField({ message: '请选择上级分类' }).safeParse('x'), []),
    '请选择上级分类',
  );
  assert.equal(
    messageAt(nullableIdField({ message: '请选择上级分类' }).safeParse('9223372036854775808'), []),
    'ID 超出范围',
  );
});

test('品牌/单位/分类：id 与 version 约束一致生效（回归参差）', () => {
  assert.equal(messageAt(BrandUpdateSchema.safeParse({ id: '0', name: '甲', version: 0 }), ['id']), 'ID 格式不正确');
  assert.equal(
    messageAt(BrandUpdateSchema.safeParse({ id: '1', name: '甲', version: -1 }), ['version']),
    '版本号不能为负',
  );
  assert.equal(BrandUpdateSchema.safeParse({ id: '1', name: '甲', version: 0 }).success, true);
  assert.equal(messageAt(BrandIdSchema.safeParse({ id: '0' }), ['id']), 'ID 格式不正确');
  assert.equal(
    messageAt(UnitUpdateSchema.safeParse({ id: '0', name: '件', version: 0 }), ['id']),
    'ID 格式不正确',
  );
  assert.equal(
    messageAt(CategoryUpdateSchema.safeParse({ id: '0', name: '类', parentId: null }), ['id']),
    'ID 格式不正确',
  );
  assert.equal(messageAt(CategorySaveSchema.safeParse({ name: '类', parentId: '-1' }), ['parentId']), 'ID 格式不正确');
});

test('countField：非负整数 + 安全上限（允许 0）', () => {
  assert.equal(countField('删除行数').safeParse(0).success, true);
  assert.equal(countField('删除行数').safeParse(5).success, true);
  assert.equal(countField('删除行数').safeParse(ID_MAX).success, true);
  assert.equal(messageAt(countField('删除行数').safeParse(-1), []), '删除行数不能为负');
  assert.equal(messageAt(countField('删除行数').safeParse(1.5), []), '删除行数须为整数');
  assert.equal(messageAt(countField('删除行数').safeParse(ID_MAX + 1), []), '删除行数超出安全范围');
  assert.equal(messageAt(countField('删除行数').safeParse('x'), []), '删除行数须为数字');
  assert.equal(messageAt(countField('删除行数').safeParse(NaN), []), '删除行数须为数字');
  assert.equal(messageAt(countField('删除行数').safeParse(Infinity), []), '删除行数须为数字');
  assert.equal(messageAt(countField().safeParse(-1), []), '数量不能为负');
});

test('idListField：元素走 idField + 整体上限与文案', () => {
  assert.equal(idListField({ max: 3 }).safeParse(['1', '2']).success, true);
  assert.equal(messageAt(idListField({ max: 3 }).safeParse([]), []), '请先选择');
  assert.equal(messageAt(idListField({ max: 3 }).safeParse([0]), [0]), 'ID 格式不正确');
  assert.equal(messageAt(idListField({ max: 3 }).safeParse(['1', '2', '3', '4']), []), '最多选择 3 项');
  assert.equal(
    messageAt(
      idListField({ max: 2, emptyMessage: '请先勾选客户', maxMessage: '单次最多 2 个客户' }).safeParse([]),
      [],
    ),
    '请先勾选客户',
  );
});

test('idListField：重复 id 折叠成集合（上限仍按去重前判）', () => {
  const r = idListField({ max: 3 }).safeParse(['2', '2', '1']);
  assert.equal(r.success, true);
  // 批量语义是"选中这些行"：下游按入参循环（skipped 逐 id 拼），重复会让同一行被说两遍
  assert.deepEqual(r.success ? r.data : null, ['2', '1']);
  // 上限是"这次请求最多带多少个 id"，不看去重后的集合大小
  assert.equal(messageAt(idListField({ max: 3 }).safeParse(['1', '1', '1', '2']), []), '最多选择 3 项');
  // 真实消费面：单位批量删除的入参（与品牌同构，共用 idListField）
  const batch = UnitBatchIdsSchema.safeParse({ ids: ['9', '9', '7'] });
  assert.equal(batch.success, true);
  assert.deepEqual(batch.success ? batch.data.ids : null, ['9', '7']);
});

test('versionField.minMessage：覆盖负数文案（expectedVersion 场景）', () => {
  assert.equal(versionField({ minMessage: '缺少版本信息' }).safeParse(0).success, true);
  assert.equal(messageAt(versionField({ minMessage: '缺少版本信息' }).safeParse(-1), []), '缺少版本信息');
});
