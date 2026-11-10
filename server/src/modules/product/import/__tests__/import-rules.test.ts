import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ProductImportRowSchema } from '@butler/api-contracts';
import {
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
