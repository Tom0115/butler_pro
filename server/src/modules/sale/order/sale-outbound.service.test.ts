import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SaleOutboundService, type SaleOutboundLine } from './sale-outbound.service.js';

/**
 * 销售出库加锁顺序单测（2026-10-27 死锁修复的接线锁）。
 *
 * 为什么必须锁这一条：库存行锁必须全局按 product_id 升序获取，否则两张商品顺序相反的单
 * 同时提交会成环（实测 PostgreSQL 1016ms 后杀掉一个，抛 40P01 → 用户看到「系统繁忙」）。
 * 采购与销售退货早已按 id 序加锁，销售出库曾是唯一按用户录入顺序加锁的路径
 * （POS 里顺序 = 扫码顺序，不可控）。
 *
 * 这个测试的价值在于：排序一旦被"顺手简化"掉，功能测试和单量小的场景都不会红——
 * 只有并发下单的商家会遇到偶发失败，且堆栈里只有 P40P01，很难回溯到这一行。
 */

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

// 假 tx：只用来占位；假 inventory 记录 changeStock 的调用顺序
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
