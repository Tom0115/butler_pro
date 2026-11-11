import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ProductImportRowSchema } from '@butler/api-contracts';
import {
  categoryPathShapeIssue,
  detectFileCodeDuplicates,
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
  const parsed = ProductImportRowSchema.safeParse({ name: '', unitName: '个', salePrice: 'abc' });
  assert.equal(parsed.success, false);
  const issues = mapZodIssues(parsed.error!);
  assert.ok(issues.length >= 2);
  assert.ok(issues.every((i) => i.code === 'PRODUCT_IMPORT_FIELD_INVALID'));
  const columns = issues.map((i) => i.column);
  assert.ok(columns.includes('商品名称'));
  assert.ok(columns.includes('销售价'));
});

test('detectFileCodeDuplicates 排除空码与非法形态码，按 lower 归一并指向首个同码行', () => {
  const dups = detectFileCodeDuplicates([
    { row: 2, codeNorm: 'ABC', codeInvalid: false },
    { row: 3, codeNorm: 'abc', codeInvalid: false },
    { row: 4, codeNorm: '', codeInvalid: false },
    { row: 5, codeNorm: 'bad code', codeInvalid: true },
    { row: 6, codeNorm: 'BAD CODE', codeInvalid: true },
    { row: 7, codeNorm: 'Abc', codeInvalid: false },
  ]);
  assert.equal(dups.size, 2);
  assert.equal(dups.get(1), 2);
  assert.equal(dups.get(5), 2);
  assert.equal(dups.has(2), false);
  assert.equal(dups.has(3), false);
  assert.equal(dups.has(4), false);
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
