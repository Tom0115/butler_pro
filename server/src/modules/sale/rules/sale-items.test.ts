// sale-items 单测（随 pnpm test）：合计口径与落库映射的关键不变量
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { saleItemCreateData, computeSaleTotals } from './sale-items.js';
import type { SaleOutboundLine } from '../order/sale-outbound.service.js';

// canonical 文本形态的行（金额/税额已折算，出口 buildLines 产物）
function line(over: Partial<SaleOutboundLine>): SaleOutboundLine {
  return {
    productId: 1,
    productName: '锚点品',
    unitName: '个',
    spec: null,
    brandName: null,
    productCode: 'A-1',
    searchText: '锚点品',
    listPrice: '10.00',
    qty: '3.00',
    unitPrice: '10.00',
    discountRate: 100,
    taxRate: 0,
    amount: '30.00',
    taxAmount: '0.00',
    remark: null,
    ...over,
  } as SaleOutboundLine;
}

test('computeSaleTotals：折前价税合计 = Σ(金额+税额)、taxTotal = Σ税额（两位精确）', () => {
  const t = computeSaleTotals([
    line({ amount: '30.00', taxAmount: '0.00' }),
    line({ amount: '100.00', taxAmount: '13.00' }),
    line({ productId: null, amount: '0.01', taxAmount: '0.00' }),
  ]);
  assert.deepEqual(t, { gross: '143.01', taxTotal: '13.00' });
});

test('computeSaleTotals：空行集合计为 0.00（add 空参返回 0 的口径锚定）', () => {
  assert.deepEqual(computeSaleTotals([]), { gross: '0.00', taxTotal: '0.00' });
});

test('saleItemCreateData：行 → 落库映射（id 转 bigint、canonical 两位落 qty、比率两位文本）', () => {
  const d = saleItemCreateData(
    line({ productId: 42, qty: '3', unitPrice: '10', discountRate: 95, taxRate: 13 }),
  );
  assert.equal(d.productId, 42n);
  assert.equal(d.qty, '3.00');
  assert.equal(d.unitPrice, '10.00');
  assert.equal(d.discountRate, '95.00');
  assert.equal(d.taxRate, '13.00');
  assert.equal(d.amount, '30.00');
});

test('saleItemCreateData：自定义行（productId 空）bigint 位落 null', () => {
  const d = saleItemCreateData(line({ productId: null, productCode: null, searchText: '手输品' }));
  assert.equal(d.productId, null);
  assert.equal(d.productCode, null);
  assert.equal(d.searchText, '手输品');
});
