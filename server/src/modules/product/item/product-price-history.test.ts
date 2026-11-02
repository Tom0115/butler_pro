import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Prisma } from '../../../generated/prisma-client/client.js';
import { recordPriceHistory } from './product-price-history.js';

// 价格历史写入口径（四条改价路径共用）：只落「值真的变了」的行——含 to = null（清空，2026-11-02 起 to_price 可空）；
// 未变不落行、建档时本来就空的字段不落行。数值口径先经 moneyText 收口两位再比较，避免 '8.5' 与 '8.50' 被当成两次变更。

type Rows = Array<Record<string, unknown>>;

function capture() {
  const calls: Rows[] = [];
  const tx = {
    productPriceHistory: {
      createMany: async ({ data }: { data: Rows }) => {
        calls.push(data);
        return { count: data.length };
      },
    },
  } as unknown as Prisma.TransactionClient;
  return { tx, calls };
}

describe('recordPriceHistory', () => {
  it('数值未变不落行', async () => {
    const { tx, calls } = capture();
    await recordPriceHistory(tx, 1n, '测试员', [
      { target: 'sale', from: '2.00', to: '2.00' },
      { target: 'purchase', from: '8.5', to: '8.50' },
    ]);
    assert.equal(calls.length, 0);
  });

  it('清空进货价落一行，toPrice 为 null（trace：这是「8.00 → 空」的唯一痕迹）', async () => {
    const { tx, calls } = capture();
    await recordPriceHistory(tx, 1n, '测试员', [{ target: 'purchase', from: '8.00', to: null }]);
    assert.equal(calls.length, 1);
    assert.deepEqual(
      calls[0].map((r) => [r.target, r.fromPrice, r.toPrice]),
      [['purchase', '8.00', null]],
    );
  });

  it('建档首行 from 为 null；金额按两位小数收口', async () => {
    const { tx, calls } = capture();
    await recordPriceHistory(tx, 1n, '测试员', [
      { target: 'sale', from: null, to: '2.5' },
      // 建档时进货价未填（null → null）：无变更，不落行
      { target: 'purchase', from: null, to: null },
    ]);
    assert.equal(calls.length, 1);
    assert.deepEqual(
      calls[0].map((r) => [r.target, r.fromPrice, r.toPrice]),
      [['sale', null, '2.50']],
    );
  });
});
