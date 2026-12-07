import { describe, it, test } from 'node:test';
import assert from 'node:assert/strict';
import { SALE_ITEM_KIND } from '@butler/api-contracts';
import { MoneyError } from '@butler/money-kernel';
import type { CustomPricedSaleLine, PricedSaleLine, StandardPricedSaleLine } from './sale-line.js';
import { calculateSaleOrderTotals, computeSaleTotals } from './sale-totals.js';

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

describe('calculateSaleOrderTotals（整单优惠走内核 splitOrderDiscount，无第二份实现）', () => {
  it('零优惠：应收 = 折前价税合计，税额合计照常单头存档', () => {
    const t = calculateSaleOrderTotals(
      [standardLine(), standardLine({ lineAmount: '100.00', taxAmount: '13.00' })],
      '0',
    );
    assert.deepEqual(t, {
      gross: '143.00',
      taxTotal: '13.00',
      discount: '0.00',
      net: '143.00',
      totalAmount: '143.00',
    });
  });

  it('正常优惠：应收 = 折前价税合计 − 优惠（抹零落整）', () => {
    const t = calculateSaleOrderTotals([standardLine({ lineAmount: '1023.66' })], '0.66');
    assert.equal(t.discount, '0.66');
    assert.equal(t.totalAmount, '1023.00');
  });

  it('优惠超折前合计：钳制到应收 0.00（REQUIREMENTS 的既定口径，不报错）', () => {
    const t = calculateSaleOrderTotals([standardLine()], '150');
    assert.equal(t.discount, '30.00');
    assert.equal(t.totalAmount, '0.00');
  });

  it('折前为 0：任何优惠钳制为 0', () => {
    const t = calculateSaleOrderTotals([], '10');
    assert.deepEqual(
      { gross: t.gross, discount: t.discount, totalAmount: t.totalAmount },
      { gross: '0.00', discount: '0.00', totalAmount: '0.00' },
    );
  });

  it('折前价税合计 − 优惠 ≡ 应收（逐例固定期望）', () => {
    const cases: Array<[string, string, string]> = [
      ['0', '0.00', '30.00'],
      ['0.01', '0.01', '29.99'],
      ['29.99', '29.99', '0.01'],
      ['30.00', '30.00', '0.00'],
      ['99.99', '30.00', '0.00'],
    ];
    for (const [input, discount, total] of cases) {
      const t = calculateSaleOrderTotals([standardLine()], input);
      assert.deepEqual(
        { discount: t.discount, totalAmount: t.totalAmount },
        { discount, totalAmount: total },
        input,
      );
    }
  });

  it('负优惠与超两位小数优惠由内核严格拒绝（契约层已拦，此处兜底为显式错误而非静默改数）', () => {
    assert.throws(
      () => calculateSaleOrderTotals([standardLine()], '-5'),
      (err: unknown) => err instanceof MoneyError && err.code === 'NEGATIVE_NOT_ALLOWED',
    );
    assert.throws(
      () => calculateSaleOrderTotals([standardLine()], '3.456'),
      (err: unknown) => err instanceof MoneyError && err.code === 'SCALE_EXCEEDED',
    );
  });
});
