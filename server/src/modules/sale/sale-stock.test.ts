import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ERR, INVENTORY_BIZ_TYPES } from '@butler/api-contracts';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { moveSaleStock, type SaleStockBizType, type SaleStockLine } from './sale-stock.js';

function line(productId: bigint | null, qty = '1.00'): SaleStockLine {
  return { productId, qty };
}

function makeTx() {
  const calls: Array<{ productId: bigint; changeQty: string; bizType: string; bizId: bigint | null; remark?: string }> = [];
  const tx = {
    $executeRaw: async () => 0,
    $queryRaw: async () => [{ id: 1n, qty: '0.00' }],
    inventory: { update: async () => undefined },
    inventoryRecord: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        calls.push({
          productId: data.productId as bigint,
          changeQty: data.changeQty as string,
          bizType: data.bizType as string,
          bizId: data.bizId as bigint | null,
          remark: (data.remark ?? undefined) as string | undefined,
        });
      },
    },
  } as never;
  return { tx, calls };
}

const BIZ_CASES: Array<[SaleStockBizType, string]> = [
  [INVENTORY_BIZ_TYPES.SALE_OUT, '-2.50'],
  [INVENTORY_BIZ_TYPES.REVERSE_SALE, '2.50'],
  [INVENTORY_BIZ_TYPES.SALE_RETURN, '2.50'],
  [INVENTORY_BIZ_TYPES.REVERSE_RETURN, '-2.50'],
];

const NON_POSITIVE_MESSAGE =
  '销售库存动线收到非正数量，内部不变量被破坏，请刷新后重试；持续出现请联系管理员';

describe('moveSaleStock（销售域库存动线唯一入口）', () => {
  it('四动线真相表：出库/冲退货取负，冲销售/退货保持正量，bizType 原样透传', async () => {
    for (const [bizType, expectedQty] of BIZ_CASES) {
      const { tx, calls } = makeTx();
      await moveSaleStock(tx, 42n, bizType, [line(101n, '2.50')], 9n);
      assert.equal(calls.length, 1, bizType);
      assert.equal(calls[0]!.changeQty, expectedQty, bizType);
      assert.equal(calls[0]!.bizType, bizType, bizType);
      assert.equal(calls[0]!.bizId, 42n, bizType);
    }
  });

  it('乱序录入 → 实际动库按 productId 升序（锁序全局一致，防成环死锁）', async () => {
    const { tx, calls } = makeTx();
    await moveSaleStock(tx, 42n, INVENTORY_BIZ_TYPES.SALE_OUT, [line(105n), line(101n), line(103n)], 7n);
    assert.deepEqual(
      calls.map((c) => c.productId),
      [101n, 103n, 105n],
    );
  });

  it('自定义行（productId 空）跳过，不影响其余行的顺序', async () => {
    const { tx, calls } = makeTx();
    await moveSaleStock(tx, 42n, INVENTORY_BIZ_TYPES.SALE_OUT, [line(103n), line(null), line(101n)], 7n);
    assert.deepEqual(
      calls.map((c) => c.productId),
      [101n, 103n],
    );
  });

  it('冲正方向的 remark 原样透传，出库方向不带 remark', async () => {
    const reversed = makeTx();
    await moveSaleStock(reversed.tx, 42n, INVENTORY_BIZ_TYPES.REVERSE_SALE, [line(101n)], 7n, '单据修改冲正重出');
    assert.equal(reversed.calls[0]!.remark, '单据修改冲正重出');

    const outbound = makeTx();
    await moveSaleStock(outbound.tx, 42n, INVENTORY_BIZ_TYPES.SALE_OUT, [line(101n)], 7n);
    assert.equal(outbound.calls[0]!.remark, undefined);
  });

  it('不修改调用方传入的数组（排序必须作用在副本上）', async () => {
    const { tx } = makeTx();
    const input = [line(105n), line(101n)];
    const snapshot = input.map((l) => l.productId);
    await moveSaleStock(tx, 42n, INVENTORY_BIZ_TYPES.SALE_OUT, input, 7n);
    assert.deepEqual(
      input.map((l) => l.productId),
      snapshot,
      '原地 sort 会改写调用方单据行数组（调用方后续还要用它建明细行）',
    );
  });

  it('空行集不报错', async () => {
    const { tx, calls } = makeTx();
    await moveSaleStock(tx, 42n, INVENTORY_BIZ_TYPES.SALE_OUT, [], 7n);
    assert.equal(calls.length, 0);
  });

  it('非正量入闸响亮拒绝：负量/零量/负零都抛 DATA_CONFLICT 且零流水落库', async () => {
    for (const badQty of ['-2.50', '0.00', '-0.00']) {
      const { tx, calls } = makeTx();
      await assert.rejects(
        () => moveSaleStock(tx, 42n, INVENTORY_BIZ_TYPES.SALE_OUT, [line(101n, badQty)], 7n),
        (err: unknown) =>
          err instanceof BizException &&
          err.bizCode === ERR.SYSTEM.DATA_CONFLICT &&
          err.bizMessage === NON_POSITIVE_MESSAGE,
      );
      assert.equal(calls.length, 0, badQty);
    }
  });

  it('正量闸门对冲正方向同样生效（保正量分支不放过负量输入）', async () => {
    const { tx, calls } = makeTx();
    await assert.rejects(
      () => moveSaleStock(tx, 42n, INVENTORY_BIZ_TYPES.REVERSE_SALE, [line(101n, '-1.00')], 7n),
      (err: unknown) =>
        err instanceof BizException && err.bizCode === ERR.SYSTEM.DATA_CONFLICT,
    );
    assert.equal(calls.length, 0);
  });
});
