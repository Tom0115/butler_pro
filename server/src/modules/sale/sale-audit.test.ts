import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  saleCancelLogEntry,
  saleCreateLogEntry,
  saleReturnCancelLogEntry,
  saleReturnCreateLogEntry,
  saleReturnUpdateLogEntry,
  saleUpdateLogEntry,
} from './sale-audit.js';

const op = { id: 9n, username: 't' };

describe('sale-audit 审计 builder（单据类摘要键集冻结）', () => {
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

  it('saleUpdateLogEntry：销售单 update changed 清单 + before/after + 冲正计数', () => {
    const e = saleUpdateLogEntry(op, 42n, 'XS1', {
      changed: ['remark', 'discountAmount'],
      before: { status: 'completed', lineCount: 2, totalAmount: '30.00', totalQty: '3.00' },
      after: { status: 'completed', lineCount: 4, totalAmount: '60.00', totalQty: '6.00' },
      totalAmount: '60.00',
      lines: 4,
      reversedLines: 2,
    });
    assert.equal(e.action, 'sales_update');
    assert.equal(e.targetDesc, '销售单 XS1');
    assert.deepEqual(Object.keys(e.detail as object), [
      'changed',
      'before',
      'after',
      'totalAmount',
      'lines',
      'reversedLines',
    ]);
    assert.deepEqual((e.detail as { changed: string[] }).changed, ['remark', 'discountAmount']);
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

  it('saleReturnUpdateLogEntry：退货单 update changed + before/after + returnDate', () => {
    const e = saleReturnUpdateLogEntry(op, 43n, 'TH1', {
      changed: ['returnDate', 'remark'],
      before: { status: 'completed', lineCount: 1, returnAmount: '12.00', totalQty: '1.00' },
      after: { status: 'completed', lineCount: 2, returnAmount: '24.00', totalQty: '2.00' },
      returnDate: '2026-12-06',
      lines: 2,
      reversedLines: 1,
      confirmOverReturn: true,
    });
    assert.equal(e.action, 'sale_return_update');
    assert.deepEqual(Object.keys(e.detail as object), ['changed', 'before', 'after', 'returnDate', 'lines', 'reversedLines', 'confirmOverReturn']);
    assert.deepEqual((e.detail as { changed: unknown }).changed, ['returnDate', 'remark']);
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
