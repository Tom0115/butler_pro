import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ProductImportRowDtoSchema } from '@butler/api-contracts';
import {
  categoryPathShapeIssue,
  detectFileDuplicates,
  excelRowOf,
  fileDupKeyOf,
  isMinGreaterThanMax,
  mapZodIssues,
  splitCategoryPath,
  splitImportAliases,
} from '../import-rules.js';

test('splitImportAliases 拆半角逗号/中文逗号/顿号并去空白', () => {
  assert.deepEqual(splitImportAliases('a, b，c、d'), ['a', 'b', 'c', 'd']);
  assert.deepEqual(splitImportAliases(''), []);
});

test('splitCategoryPath 逐级拆分并去空白/空段', () => {
  assert.deepEqual(splitCategoryPath('家用电器/ 厨房电器 /'), ['家用电器', '厨房电器']);
  assert.deepEqual(splitCategoryPath(''), []);
});

test('isMinGreaterThanMax 只在两者都存在时比较', () => {
  assert.equal(isMinGreaterThanMax('5.00', '3.00'), true);
  assert.equal(isMinGreaterThanMax('3.00', '5.00'), false);
  assert.equal(isMinGreaterThanMax(undefined, '5.00'), false);
  assert.equal(isMinGreaterThanMax('5.00', null), false);
});

test('excelRowOf 优先真实行号，缺省回落下标 + 2', () => {
  assert.equal(excelRowOf({ row: 7 }, 0), 7);
  assert.equal(excelRowOf({}, 0), 2);
  assert.equal(excelRowOf({ row: 0 }, 2), 4);
  assert.equal(excelRowOf(null, 0), 2);
});

test('fileDupKeyOf 归一空白与全角大小写', () => {
  assert.equal(fileDupKeyOf(' 测试品 ', '500G', '正  泰'), fileDupKeyOf('测试品', '500g', '正 泰'));
});

test('mapZodIssues 转行级 issue 并映射中文列名与字段错误码', () => {
  const parsed = ProductImportRowDtoSchema.safeParse({ name: '', unitName: '个', salePrice: 'abc' });
  assert.equal(parsed.success, false);
  const issues = mapZodIssues(parsed.error!);
  assert.ok(issues.length >= 2);
  assert.ok(issues.every((i) => i.code === 'PRODUCT_IMPORT_FIELD_INVALID'));
  const columns = issues.map((i) => i.column);
  assert.ok(columns.includes('商品名称'));
  assert.ok(columns.includes('销售价'));
});

test('detectFileDuplicates 按行序分组，非法/已跳过行不占位，名称与编码互相独立', () => {
  const result = detectFileDuplicates([
    { row: 2, nameKey: 'n1', codeKey: 'abc', eligible: true },
    { row: 3, nameKey: 'n2', codeKey: 'abc', eligible: true },
    { row: 4, nameKey: 'n1', codeKey: null, eligible: true },
    { row: 5, nameKey: 'n3', codeKey: 'bad', eligible: false },
    { row: 6, nameKey: 'n3', codeKey: 'def', eligible: true },
    { row: 7, nameKey: 'n4', codeKey: 'def', eligible: true },
    { row: 8, nameKey: 'n4', codeKey: 'ghi', eligible: true },
  ]);
  assert.deepEqual(result.nameGroups, [
    [0, 2],
    [5, 6],
  ]);
  assert.deepEqual([...result.codeRows.entries()], [
    [1, 2],
    [5, 6],
  ]);
});

test('categoryPathShapeIssue 校验级数与单级名称长度上限', () => {
  assert.equal(categoryPathShapeIssue(['A', 'B', 'C', 'D', 'E']), null);
  assert.equal(
    categoryPathShapeIssue(['A', 'B', 'C', 'D', 'E', 'F'])?.code,
    'PRODUCT_CATEGORY_LEVEL_EXCEEDED',
  );
  assert.equal(categoryPathShapeIssue(['x'.repeat(50)]), null);
  const tooLong = categoryPathShapeIssue(['A', 'x'.repeat(51)]);
  assert.equal(tooLong?.code, 'PRODUCT_CATEGORY_NAME_TOO_LONG');
  assert.ok(tooLong?.message.includes('第 2 级'));
});
