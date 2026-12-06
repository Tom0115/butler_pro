import { describe, it, test } from 'node:test';
import assert from 'node:assert/strict';
import { SALE_ITEM_KIND } from '@butler/api-contracts';
import type { CustomPricedSaleLine, PricedSaleLine, StandardPricedSaleLine } from './sale-line.js';
import {
  applyOrderDiscount,
  computeSaleTotals,
  isCompletedSalesOrder,
  saleCancelLogEntry,
  saleCreateLogEntry,
  saleReturnCancelLogEntry,
  saleReturnCreateLogEntry,
  saleReturnUpdateLogEntry,
  saleUpdateLogEntry,
} from './sale-plan.js';

const op = { id: 9n, username: 't' };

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

describe('sale-plan 审计 builder（单据类摘要键集冻结）', () => {
  it('saleCreateLogEntry：销售单 create 摘要三键', () => {
    const e = saleCreateLogEntry(op, 42n, 'XS20261206-0001', { totalAmount: '100.00', discountAmount: '0.66', lines: 3 });
    assert.deepEqual(Object.keys(e), ['userId', 'username', 'module', 'action', 'targetId', 'targetDesc', 'detail']);
    assert.equal(e.module, 'sale');
    assert.equal(e.action, 'sales_create');
    assert.equal(e.targetId, 42n);
    assert.equal(e.targetDesc, '销售单 XS20261206-0001');
    assert.deepEqual(e.detail, { totalAmount: '100.00', discountAmount: '0.66', lines: 3 });
    assert.deepEqual(Object.keys(e.detail as object), ['totalAmount', 'discountAmount', 'lines']);
  });

  it('saleUpdateLogEntry：销售单 update before/after + 冲正计数', () => {
    const e = saleUpdateLogEntry(op, 42n, 'XS1', {
      before: { status: 'completed', lineCount: 2, totalAmount: '30.00', totalQty: '3.00' },
      after: { status: 'completed', lineCount: 4, totalAmount: '60.00', totalQty: '6.00' },
      totalAmount: '60.00',
      lines: 4,
      reversedLines: 2,
    });
    assert.equal(e.action, 'sales_update');
    assert.equal(e.targetDesc, '销售单 XS1');
    assert.deepEqual(Object.keys(e.detail as object), ['before', 'after', 'totalAmount', 'lines', 'reversedLines']);
    assert.deepEqual(Object.keys((e.detail as { before: object }).before), ['status', 'lineCount', 'totalAmount', 'totalQty']);
  });

  it('saleCancelLogEntry：销售单 cancel after 状态由 builder 固定为 cancelled', () => {
    const e = saleCancelLogEntry(op, 42n, 'XS1', {
      before: { status: 'completed', lineCount: 2 },
      cancelReason: '错单',
      reversedLines: 2,
    });
    assert.equal(e.action, 'sales_cancel');
    assert.deepEqual(Object.keys(e.detail as object), ['before', 'after', 'cancelReason', 'reversedLines']);
    assert.deepEqual((e.detail as { after: unknown }).after, { status: 'cancelled' });
  });

  it('saleReturnCreateLogEntry：退货单 create 摘要六键，confirmOverReturn 空值归 undefined', () => {
    const e = saleReturnCreateLogEntry(op, 43n, 'TH20261206-0001', {
      returnAmount: '12.00',
      returnDate: '2026-12-06',
      salesOrderId: '99',
      settlement: 'cash',
      lines: 1,
      confirmOverReturn: null,
    });
    assert.equal(e.action, 'sale_return_create');
    assert.equal(e.targetDesc, '退货单 TH20261206-0001');
    assert.deepEqual(Object.keys(e.detail as object), ['returnAmount', 'returnDate', 'salesOrderId', 'settlement', 'lines', 'confirmOverReturn']);
    assert.equal((e.detail as { confirmOverReturn?: unknown }).confirmOverReturn, undefined);
  });

  it('saleReturnUpdateLogEntry：退货单 update before/after + returnDate', () => {
    const e = saleReturnUpdateLogEntry(op, 43n, 'TH1', {
      before: { status: 'completed', lineCount: 1, returnAmount: '12.00', totalQty: '1.00' },
      after: { status: 'completed', lineCount: 2, returnAmount: '24.00', totalQty: '2.00' },
      returnDate: '2026-12-06',
      lines: 2,
      reversedLines: 1,
      confirmOverReturn: true,
    });
    assert.equal(e.action, 'sale_return_update');
    assert.deepEqual(Object.keys(e.detail as object), ['before', 'after', 'returnDate', 'lines', 'reversedLines', 'confirmOverReturn']);
    assert.equal((e.detail as { confirmOverReturn?: unknown }).confirmOverReturn, true);
  });

  it('saleReturnCancelLogEntry：退货单 cancel after 状态由 builder 固定为 cancelled', () => {
    const e = saleReturnCancelLogEntry(op, 43n, 'TH1', {
      before: { status: 'completed', lineCount: 1 },
      cancelReason: null,
      reversedLines: 1,
    });
    assert.equal(e.action, 'sale_return_cancel');
    assert.deepEqual(Object.keys(e.detail as object), ['before', 'after', 'cancelReason', 'reversedLines']);
    assert.deepEqual((e.detail as { after: unknown }).after, { status: 'cancelled' });
  });
});
