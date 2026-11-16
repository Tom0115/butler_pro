import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isCompletedSalesOrder } from '../sale-status.js';

test('isCompletedSalesOrder：仅 completed 可编辑/开票', () => {
  assert.equal(isCompletedSalesOrder('completed'), true);
  assert.equal(isCompletedSalesOrder('cancelled'), false);
  assert.equal(isCompletedSalesOrder('pending'), false);
});
