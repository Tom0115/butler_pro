import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { findReferencedProductIds } from '../lifecycle/product-reference.js';

type RefDb = Parameters<typeof findReferencedProductIds>[0];

type Group = Array<{ productId: bigint | null; _count: { _all: number } }>;

function table(rows: Group, tag: string, called: string[]) {
  return {
    groupBy: async () => {
      called.push(tag);
      return rows;
    },

    findMany: () => {
      throw new Error(`引用预检不得用 findMany（全量取回 + 内存去重），${tag} 应走 groupBy`);
    },
  };
}

describe('findReferencedProductIds', () => {
  it('覆盖销售 / 进货 / 退货 / 盘点四类明细，并按商品汇总引用数', async () => {
    const called: string[] = [];
    const db = {
      salesOrderItem: table(
        [
          { productId: 1n, _count: { _all: 2 } },
          { productId: 2n, _count: { _all: 1 } },
        ],
        'sales',
        called,
      ),
      purchaseItem: table([{ productId: 2n, _count: { _all: 3 } }], 'purchase', called),
      saleReturnItem: table([{ productId: 3n, _count: { _all: 1 } }], 'returns', called),
      stocktakingItem: table([{ productId: 4n, _count: { _all: 5 } }], 'stocktakes', called),
    };

    const refs = await findReferencedProductIds(db as unknown as RefDb, [1n, 2n, 3n, 4n, 5n]);

    assert.deepEqual(called.sort(), ['purchase', 'returns', 'sales', 'stocktakes']);

    assert.deepEqual(
      [...refs].sort((a, b) => Number(a[0] - b[0])),
      [
        [1n, 2],
        [2n, 4],
        [3n, 1],
        [4n, 5],
      ],
    );
    assert.equal(refs.get(5n), undefined, '没被引用的商品不进 Map');
  });

  it('product_id 为 null 的自定义行不计入引用集合', async () => {
    const called: string[] = [];
    const db = {
      salesOrderItem: table(
        [
          { productId: null, _count: { _all: 4 } },
          { productId: 9n, _count: { _all: 1 } },
        ],
        'sales',
        called,
      ),
      purchaseItem: table([], 'purchase', called),
      saleReturnItem: table([{ productId: null, _count: { _all: 2 } }], 'returns', called),
      stocktakingItem: table([], 'stocktakes', called),
    };
    const refs = await findReferencedProductIds(db as unknown as RefDb, [9n, 10n]);
    assert.deepEqual([...refs], [[9n, 1]]);
  });

  it('空入参不发任何查询（批量删除全跳过时不白跑四张表）', async () => {
    let calls = 0;
    const db = {
      salesOrderItem: { groupBy: async () => void (calls += 1) },
      purchaseItem: { groupBy: async () => void (calls += 1) },
      saleReturnItem: { groupBy: async () => void (calls += 1) },
      stocktakingItem: { groupBy: async () => void (calls += 1) },
    };
    const refs = await findReferencedProductIds(db as unknown as RefDb, []);
    assert.equal(refs.size, 0);
    assert.equal(calls, 0);
  });
});
