
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { saleItemCreateData, computeSaleTotals } from './sale-items.js';
import type { PricedSaleLine } from '../order/sale-line-builder.js';

function line(over: Partial<PricedSaleLine>): PricedSaleLine {
  return {
    kind: 'standard',
    productId: 1,
    productName: '锚点品',
    unitName: '个',
    spec: null,
    brandName: null,
    productCode: 'A-1',
    searchText: '锚点品',
    catalogUnitPrice: '10.00',
    catalogPurchasePrice: null,
    preDiscountUnitPrice: '10.00',
    qty: '3.00',
    finalUnitPrice: '10.00',
    discountRate: 100,
    taxRate: 0,
    lineAmount: '30.00',
    taxAmount: '0.00',
    remark: null,
    ...over,
  };
}

test('computeSaleTotals：折前价税合计 = Σ(金额+税额)、taxTotal = Σ税额（两位精确）', () => {
  const t = computeSaleTotals([
    line({ lineAmount: '30.00', taxAmount: '0.00' }),
    line({ lineAmount: '100.00', taxAmount: '13.00' }),
    line({ productId: null, lineAmount: '0.01', taxAmount: '0.00' }),
  ]);
  assert.deepEqual(t, { gross: '143.01', taxTotal: '13.00' });
});

test('computeSaleTotals：空行集合计为 0.00（add 空参返回 0 的口径锚定）', () => {
  assert.deepEqual(computeSaleTotals([]), { gross: '0.00', taxTotal: '0.00' });
});

test('saleItemCreateData：行 → 落库映射（id 转 bigint、canonical 两位落 qty、比率两位文本）', () => {
  const d = saleItemCreateData(
    line({ productId: 42, qty: '3', finalUnitPrice: '10', discountRate: 95, taxRate: 13 }),
  );
  assert.equal(d.productId, 42n);
  assert.equal(d.qty, '3.00');
  assert.equal(d.finalUnitPrice, '10.00');
  assert.equal(d.discountRate, '95.00');
  assert.equal(d.taxRate, '13.00');
  assert.equal(d.lineAmount, '30.00');
});

test('saleItemCreateData：自定义行（productId 空）bigint 位落 null', () => {
  const d = saleItemCreateData(line({ productId: null, productCode: null, searchText: '手输品' }));
  assert.equal(d.productId, null);
  assert.equal(d.productCode, null);
  assert.equal(d.searchText, '手输品');
});