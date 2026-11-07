import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SaleOutboundService, type SaleOutboundLine } from './sale-outbound.service.js';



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
  const calls: Array<{ productId: number; changeQty: string; bizType: string; bizId: number }> = [];
  const inventory = {
    changeStock: async (_tx: unknown, input: { productId: number; changeQty: { toString(): string }; bizType: string; bizId: number }) => {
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
    await service.outbound({} as never, 42, [line(105), line(101), line(103)], 7);
    assert.deepEqual(
      calls.map((c) => c.productId),
      [101, 103, 105],
    );
  });

  it('扣的是负数（出库）；bizType/bizId/操作人原样透传', async () => {
    const { service, calls } = makeService();
    await service.outbound({} as never, 42, [line(101, '2.50')], 9);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.changeQty, '-2.5');
    assert.equal(calls[0]!.bizType, 'sale_out');
    assert.equal(calls[0]!.bizId, 42);
  });

  it('自定义行（productId 空）跳过，不影响其余行的顺序', async () => {
    const { service, calls } = makeService();
    await service.outbound({} as never, 42, [line(103), line(null), line(101)], 7);
    assert.deepEqual(
      calls.map((c) => c.productId),
      [101, 103],
    );
  });

  it('不修改调用方传入的数组（排序必须作用在副本上）', async () => {
    const { service } = makeService();
    const input = [line(105), line(101)];
    const snapshot = input.map((l) => l.productId);
    await service.outbound({} as never, 42, input, 7);
    assert.deepEqual(
      input.map((l) => l.productId),
      snapshot,
      '原地 sort 会改写调用方单据行数组（调用方后续还要用它建明细行）',
    );
  });

  it('空行集不报错', async () => {
    const { service, calls } = makeService();
    await service.outbound({} as never, 42, [], 7);
    assert.equal(calls.length, 0);
  });
});
