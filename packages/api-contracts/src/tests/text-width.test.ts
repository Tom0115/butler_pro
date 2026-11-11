import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SalesItemInputSchema, SaleHoldItemSchema } from '../sales/sales.js';
import { SaleReturnItemInputSchema } from '../sales/sale-return.js';
import { ProductImportRowSchema } from '../product/import/row.js';
import { TEXT_LIMITS } from '../core/text-limits.js';

const unitAtLimit = 'u'.repeat(TEXT_LIMITS.unitName);
const unitOverLimit = 'u'.repeat(TEXT_LIMITS.unitName + 1);

test('销售/退货/挂单自定义行单位名上限 = TEXT_LIMITS.unitName', () => {
  for (const schema of [SalesItemInputSchema, SaleReturnItemInputSchema, SaleHoldItemSchema]) {
    assert.equal(schema.safeParse({ qty: '1', unitPrice: '1', unit: unitAtLimit }).success, true);
    assert.equal(schema.safeParse({ qty: '1', unitPrice: '1', unit: unitOverLimit }).success, false);
  }
});

test('导入行单位名上限 = TEXT_LIMITS.unitName', () => {
  const base = { name: '测试品', salePrice: '1', unitName: unitAtLimit };
  assert.equal(ProductImportRowSchema.safeParse(base).success, true);
  assert.equal(ProductImportRowSchema.safeParse({ ...base, unitName: unitOverLimit }).success, false);
});
