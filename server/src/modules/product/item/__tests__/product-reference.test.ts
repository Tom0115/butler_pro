import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { findReferencedProductIds } from '../product-db.js';

type RefDb = Parameters<typeof findReferencedProductIds>[0];

function db(rows: Array<{ productId: bigint; count: bigint | number }>, calls: string[]) {
  return {
    $queryRaw: async (q: unknown) => {
      const strings = Array.isArray(q)
        ? (q as string[])
        : ((q as { strings?: string[] })?.strings ?? []);
      calls.push(strings.join('?'));
      return rows;
    },
  };
}

describe('findReferencedProductIds', () => {
  it('一次 UNION 覆盖销售 / 退货两类明细，并按商品汇总引用数', async () => {
    const calls: string[] = [];
    const refs = await findReferencedProductIds(
      db(
        [
          { productId: 1n, count: 2 },
          { productId: 2n, count: 4 },
          { productId: 3n, count: 1 },
        ],
        calls,
      ) as unknown as RefDb,
      [1n, 2n, 3n, 5n],
    );

    assert.equal(calls.length, 1, '引用预检必须单条 SQL');
    assert.match(calls[0] ?? '', /sales_order_items/);
    assert.match(calls[0] ?? '', /sale_return_items/);
    assert.doesNotMatch(calls[0] ?? '', /purchase_items/);
    assert.deepEqual(
      [...refs].sort((a, b) => Number(a[0] - b[0])),
      [
        [1n, 2],
        [2n, 4],
        [3n, 1],
      ],
    );
    assert.equal(refs.get(5n), undefined, '没被引用的商品不进 Map');
  });

  it('空入参不发任何查询', async () => {
    let calls = 0;
    const refs = await findReferencedProductIds(
      {
        $queryRaw: async () => {
          calls += 1;
          return [];
        },
      } as unknown as RefDb,
      [],
    );
    assert.equal(refs.size, 0);
    assert.equal(calls, 0);
  });
});
