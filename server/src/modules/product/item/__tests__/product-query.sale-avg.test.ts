import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ProductQueryService } from '../read/product-query.service.js';
import type { PrismaService } from '../../../prisma/prisma.service.js';

function serviceWith(
  sales: { qty: string; amount: string },
  returns: { qty: string; amount: string },
  salePrice = '10.00',
): ProductQueryService {
  const prisma = {
    product: { findUnique: async () => ({ salePrice }) },
    salesOrderItem: { aggregate: async () => ({ _sum: { qty: sales.qty, amount: sales.amount } }) },
    saleReturnItem: { aggregate: async () => ({ _sum: { qty: returns.qty, amount: returns.amount } }) },
    $transaction: async (arg: unknown) =>
      Array.isArray(arg) ? Promise.all(arg) : (arg as (tx: unknown) => unknown)({}),
  };
  return new ProductQueryService(prisma as unknown as PrismaService);
}

describe('ProductQueryService.saleAvg 净销售口径', () => {
  it('扣掉退货后按净量/净额算均价，并回带退货量与退货率', async () => {
    const svc = serviceWith(
      { qty: '200', amount: '3000.00' },
      { qty: '100', amount: '1000.00' },
      '10.00',
    );
    const r = await svc.saleAvg(1);
    assert.equal(r.avgUnitPrice, '20.00');
    assert.equal(r.qty, '100.00');
    assert.equal(r.returnQty, '100.00');
    assert.equal(r.returnRate, '50.00');
    assert.equal(r.deviationPct, '+100.00');
  });

  it('退货把销量退光（净量为负）：均价 null、qty 归 0.00、退货率照算', async () => {
    const svc = serviceWith(
      { qty: '5', amount: '50.00' },
      { qty: '8', amount: '80.00' },
      '10.00',
    );
    const r = await svc.saleAvg(1);
    assert.equal(r.avgUnitPrice, null);
    assert.equal(r.qty, '0.00');
    assert.equal(r.returnQty, '8.00');
    assert.equal(r.returnRate, '160.00');
  });

  it('无退货时与毛口径一致', async () => {
    const svc = serviceWith(
      { qty: '10', amount: '91.00' },
      { qty: '0', amount: '0.00' },
      '10.00',
    );
    const r = await svc.saleAvg(1);
    assert.equal(r.avgUnitPrice, '9.10');
    assert.equal(r.returnQty, '0.00');
    assert.equal(r.returnRate, '0.00');
  });
});
