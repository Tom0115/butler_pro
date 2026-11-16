import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ERR } from '@butler/api-contracts';
import { SaleQueryService } from '../sale-query.service.js';

function serviceWith(row: unknown) {
  return new SaleQueryService({ salesOrder: { findUnique: async () => row } } as never);
}

test('invoiceSheet：作废单拒绝生成开票清单', async () => {
  await assert.rejects(
    () => serviceWith({ status: 'cancelled' }).invoiceSheet(1),
    (e: unknown) => (e as { bizCode?: string }).bizCode === ERR.ORDER.NOT_EDITABLE,
  );
});

test('invoiceSheet：不存在单拒绝生成开票清单', async () => {
  await assert.rejects(
    () => serviceWith(null).invoiceSheet(1),
    (e: unknown) => (e as { bizCode?: string }).bizCode === ERR.ORDER.NOT_EDITABLE,
  );
});
