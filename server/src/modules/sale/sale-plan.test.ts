import { describe, it, test } from 'node:test';
import assert from 'node:assert/strict';
import { SALE_ITEM_KIND } from '@butler/api-contracts';
import type { CustomPricedSaleLine, PricedSaleLine, StandardPricedSaleLine } from './sale-line.js';
import { applyOrderDiscount, computeSaleTotals, isCompletedSalesOrder } from './sale-plan.js';

function standardLine(over: Partial<StandardPricedSaleLine> = {}): StandardPricedSaleLine {
  return {
    kind: SALE_ITEM_KIND.STANDARD,
    productId: 1n,
    productName: '锚点品',
    unitName: '个',
    spec: null,
    brandName: null,
    productCode: 'A-1',
    searchText: '锚点品',
    preDiscountUnitPrice: '10.00',
    qty: '3.00',
    finalUnitPrice: '10.00',
    discountRate: '100.00',
    taxRate: '0.00',
    lineAmount: '30.00',
    taxAmount: '0.00',
    remark: null,
    ...over,
  };
}

function customLine(over: Partial<CustomPricedSaleLine> = {}): CustomPricedSaleLine {
  return {
    kind: SALE_ITEM_KIND.CUSTOM,
    productId: null,
    productName: '手输品',
    unitName: '个',
    spec: null,
    brandName: null,
    productCode: null,
    searchText: '手输品',
    preDiscountUnitPrice: '10.00',
    qty: '3.00',
    finalUnitPrice: '10.00',
    discountRate: '100.00',
    taxRate: '0.00',
    lineAmount: '30.00',
    taxAmount: '0.00',
    remark: null,
    ...over,
  };
}

test('computeSaleTotals：折前价税合计 = Σ(金额+税额)、taxTotal = Σ税额（两位精确）', () => {
  const lines: PricedSaleLine[] = [
    standardLine({ lineAmount: '30.00', taxAmount: '0.00' }),
    standardLine({ lineAmount: '100.00', taxAmount: '13.00' }),
    customLine({ lineAmount: '0.01', taxAmount: '0.00' }),
  ];
  const t = computeSaleTotals(lines);
  assert.deepEqual(t, { gross: '143.01', taxTotal: '13.00' });
});

test('computeSaleTotals：空行集合计为 0.00（add 空参返回 0 的口径锚定）', () => {
  assert.deepEqual(computeSaleTotals([]), { gross: '0.00', taxTotal: '0.00' });
});

describe('applyOrderDiscount', () => {
  it('零优惠：净额 = 折前，恒等且 canonical 两位', () => {
    const r = applyOrderDiscount('1023.66', '0');
    assert.deepEqual(r, { gross: '1023.66', discount: '0.00', net: '1023.66' });
  });

  it('正常优惠：抹零场景净额落整', () => {
    const r = applyOrderDiscount('1023.66', '0.66');
    assert.equal(r.net, '1023.00');
    assert.equal(r.discount, '0.66');
  });

  it('砍价让利：优惠后净额为应收口径', () => {
    const r = applyOrderDiscount('327.50', '27.50');
    assert.deepEqual(r, { gross: '327.50', discount: '27.50', net: '300.00' });
  });

  it('优惠超折前合计：钳制到收 0 元', () => {
    const r = applyOrderDiscount('100.00', '150');
    assert.deepEqual(r, { gross: '100.00', discount: '100.00', net: '0.00' });
  });

  it('负输入归 0（契约层已拦负数，此处兜底）', () => {
    const r = applyOrderDiscount('100.00', '-5');
    assert.equal(r.discount, '0.00');
    assert.equal(r.net, '100.00');
  });

  it('折前金额为负：显式拒绝，不生成负净额', () => {
    assert.throws(() => applyOrderDiscount('-100.00', '0'), /折前金额不能为负/);
  });

  it('折前为 0：任何优惠钳制为 0', () => {
    const r = applyOrderDiscount('0', '10');
    assert.deepEqual(r, { gross: '0.00', discount: '0.00', net: '0.00' });
  });

  it('超两位小数输入按 half-up 归一到分', () => {
    const r = applyOrderDiscount('100.00', '3.456');
    assert.equal(r.discount, '3.46');
    assert.equal(r.net, '96.54');
  });
});

test('isCompletedSalesOrder：仅 completed 可编辑/开票', () => {
  assert.equal(isCompletedSalesOrder('completed'), true);
  assert.equal(isCompletedSalesOrder('cancelled'), false);
  assert.equal(isCompletedSalesOrder('pending'), false);
});
