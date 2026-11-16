import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SaleOutboundService, type SaleOutboundLine } from '../sale-outbound.service.js';

function line(productId: number | null, qty = '1.00'): SaleOutboundLine {
  return {
    productId,
    qty,
    unitPrice: '10.00',
    discountRate: 0,
    taxRate: 0,
    amount: '10.00',
    taxAmount: '0.00',
    remark: null,
  };
}

function makeService() {
  const calls: Array<{ productId: bigint; changeQty: string; bizType: string; bizId: bigint | null }> = [];
  const inventory = {
    changeStock: async (_tx: unknown, input: { productId: bigint; changeQty: { toString(): string }; bizType: string; bizId: bigint | null }) => {
      calls.push({
        productId: input.productId,
        changeQty: input.changeQty.toString(),
        bizType: input.bizType,
        bizId: input.bizId,
      });
      return { afterQty: '0' };
    },
  };
  const service = new SaleOutboundService(inventory as never);
  return { service, calls };
}

describe('SaleOutboundService.outbound', () => {
  it('乱序录入 → 实际扣库按 productId 升序（锁序全局一致，防成环死锁）', async () => {
    const { service, calls } = makeService();
    await service.outbound({} as never, 42n, [line(105), line(101), line(103)], 7n);
    assert.deepEqual(
      calls.map((c) => c.productId),
      [101n, 103n, 105n],
    );
  });

  it('扣的是负数（出库）；bizType/bizId/操作人原样透传', async () => {
    const { service, calls } = makeService();
    await service.outbound({} as never, 42n, [line(101, '2.50')], 9n);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.changeQty, '-2.5');
    assert.equal(calls[0]!.bizType, 'sale_out');
    assert.equal(calls[0]!.bizId, 42n);
  });

  it('自定义行（productId 空）跳过，不影响其余行的顺序', async () => {
    const { service, calls } = makeService();
    await service.outbound({} as never, 42n, [line(103), line(null), line(101)], 7n);
    assert.deepEqual(
      calls.map((c) => c.productId),
      [101n, 103n],
    );
  });

  it('不修改调用方传入的数组（排序必须作用在副本上）', async () => {
    const { service } = makeService();
    const input = [line(105), line(101)];
    const snapshot = input.map((l) => l.productId);
    await service.outbound({} as never, 42n, input, 7n);
    assert.deepEqual(
      input.map((l) => l.productId),
      snapshot,
      '原地 sort 会改写调用方单据行数组（调用方后续还要用它建明细行）',
    );
  });

  it('空行集不报错', async () => {
    const { service, calls } = makeService();
    await service.outbound({} as never, 42n, [], 7n);
    assert.equal(calls.length, 0);
  });
});
