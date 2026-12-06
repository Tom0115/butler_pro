import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { INVENTORY_BIZ_TYPES } from '@butler/api-contracts';
import { moveSaleStock, type SaleStockBizType } from './sale-stock.js';

type StockLine = { productId: bigint | null; qty: string };

function line(productId: bigint | null, qty = '1.00'): StockLine {
  return { productId, qty };
}

function makeInventory() {
  const calls: Array<{ productId: bigint; changeQty: string; bizType: string; bizId: bigint | null; remark?: string }> = [];
  const inventory = {
    changeStock: async (_tx: unknown, input: { productId: bigint; changeQty: { toString(): string }; bizType: string; bizId: bigint | null; remark?: string }) => {
      calls.push({
        productId: input.productId,
        changeQty: input.changeQty.toString(),
        bizType: input.bizType,
        bizId: input.bizId,
        remark: input.remark,
      });
      return { afterQty: '0' };
    },
  };
  return { inventory, calls };
}

const BIZ_CASES: Array<[SaleStockBizType, string]> = [
  [INVENTORY_BIZ_TYPES.SALE_OUT, '-2.50'],
  [INVENTORY_BIZ_TYPES.REVERSE_SALE, '2.50'],
  [INVENTORY_BIZ_TYPES.SALE_RETURN, '2.50'],
  [INVENTORY_BIZ_TYPES.REVERSE_RETURN, '-2.50'],
];

describe('moveSaleStock（销售域库存动线唯一入口）', () => {
  it('四动线真相表：出库/冲退货取负，冲销售/退货保持正量，bizType 原样透传', async () => {
    for (const [bizType, expectedQty] of BIZ_CASES) {
      const { inventory, calls } = makeInventory();
      await moveSaleStock({} as never, inventory as never, 42n, bizType, [line(101n, '2.50')], 9n);
      assert.equal(calls.length, 1, bizType);
      assert.equal(calls[0]!.changeQty, expectedQty, bizType);
      assert.equal(calls[0]!.bizType, bizType, bizType);
      assert.equal(calls[0]!.bizId, 42n, bizType);
    }
  });

  it('乱序录入 → 实际动库按 productId 升序（锁序全局一致，防成环死锁）', async () => {
    const { inventory, calls } = makeInventory();
    await moveSaleStock({} as never, inventory as never, 42n, INVENTORY_BIZ_TYPES.SALE_OUT, [line(105n), line(101n), line(103n)], 7n);
    assert.deepEqual(
      calls.map((c) => c.productId),
      [101n, 103n, 105n],
    );
  });

  it('自定义行（productId 空）跳过，不影响其余行的顺序', async () => {
    const { inventory, calls } = makeInventory();
    await moveSaleStock({} as never, inventory as never, 42n, INVENTORY_BIZ_TYPES.SALE_OUT, [line(103n), line(null), line(101n)], 7n);
    assert.deepEqual(
      calls.map((c) => c.productId),
      [101n, 103n],
    );
  });

  it('冲正方向的 remark 原样透传，出库方向不带 remark', async () => {
    const reversed = makeInventory();
    await moveSaleStock({} as never, reversed.inventory as never, 42n, INVENTORY_BIZ_TYPES.REVERSE_SALE, [line(101n)], 7n, '单据修改冲正重出');
    assert.equal(reversed.calls[0]!.remark, '单据修改冲正重出');

    const outbound = makeInventory();
    await moveSaleStock({} as never, outbound.inventory as never, 42n, INVENTORY_BIZ_TYPES.SALE_OUT, [line(101n)], 7n);
    assert.equal(outbound.calls[0]!.remark, undefined);
  });

  it('不修改调用方传入的数组（排序必须作用在副本上）', async () => {
    const { inventory } = makeInventory();
    const input = [line(105n), line(101n)];
    const snapshot = input.map((l) => l.productId);
    await moveSaleStock({} as never, inventory as never, 42n, INVENTORY_BIZ_TYPES.SALE_OUT, input, 7n);
    assert.deepEqual(
      input.map((l) => l.productId),
      snapshot,
      '原地 sort 会改写调用方单据行数组（调用方后续还要用它建明细行）',
    );
  });

  it('空行集不报错', async () => {
    const { inventory, calls } = makeInventory();
    await moveSaleStock({} as never, inventory as never, 42n, INVENTORY_BIZ_TYPES.SALE_OUT, [], 7n);
    assert.equal(calls.length, 0);
  });
});

