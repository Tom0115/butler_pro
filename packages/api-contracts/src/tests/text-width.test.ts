import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SalesItemInputSchema } from '../sales/sales.js';
import { SaleReturnItemInputSchema } from '../sales/sale-return.js';
import { ProductImportRowDtoSchema } from '../product/import/row.js';
import { TEXT_LIMITS } from '../core/text-limits.js';
import { CATEGORY_PATH_MAX } from '../dictionaries/category.js';

const unitAtLimit = 'u'.repeat(TEXT_LIMITS.unitName);
const unitOverLimit = 'u'.repeat(TEXT_LIMITS.unitName + 1);

test('销售/退货自定义行单位名上限 = TEXT_LIMITS.unitName', () => {
  for (const schema of [SalesItemInputSchema, SaleReturnItemInputSchema]) {
    assert.equal(schema.safeParse({ productId: null, qty: '1', name: '商品', preDiscountUnitPrice: '1', finalUnitPrice: '1', unit: unitAtLimit }).success, true);
    assert.equal(schema.safeParse({ productId: null, qty: '1', name: '商品', preDiscountUnitPrice: '1', finalUnitPrice: '1', unit: unitOverLimit }).success, false);
  }
});

test('导入行单位名上限 = TEXT_LIMITS.unitName', () => {
  const base = { name: '测试品', salePrice: '1', unitName: unitAtLimit };
  assert.equal(ProductImportRowDtoSchema.safeParse(base).success, true);
  assert.equal(ProductImportRowDtoSchema.safeParse({ ...base, unitName: unitOverLimit }).success, false);
});

test('导入行分类路径上限 = CATEGORY_PATH_MAX（派生=5×50+4×3）', () => {
  assert.equal(CATEGORY_PATH_MAX, 5 * TEXT_LIMITS.categoryName + 4 * 3);
  const base = { name: '测试品', salePrice: '1', unitName: unitAtLimit };
  assert.equal(
    ProductImportRowDtoSchema.safeParse({ ...base, categoryPath: 'a'.repeat(CATEGORY_PATH_MAX) }).success,
    true,
  );
  assert.equal(
    ProductImportRowDtoSchema.safeParse({ ...base, categoryPath: 'a'.repeat(CATEGORY_PATH_MAX + 1) })
      .success,
    false,
  );
});
