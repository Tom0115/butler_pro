import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { findReferencedProductIds } from './product-reference.js';

// 商品引用口径的唯一实现（2026-11-04）：单删/批删共用，四类单据明细全覆盖。
// 这里锁三件事：
// ① 四张表都查——漏掉任一张，那一类单据就会在商品删除时失去应用层保护（只剩 FK 的泛化 409）；
// ② 查询形态必须是 groupBy——`findMany({ distinct })` 在 Prisma 里是「全量取回 + 内存去重」（坑 172），
//    stub 里只放 groupBy、findMany 直接抛错，退化回 distinct 会立刻红；
// ③ 计数按商品汇总（引用数要进用户可见的拒绝文案）。
type RefDb = Parameters<typeof findReferencedProductIds>[0];

// groupBy 的返回形状：by: ['productId'] + _count: { _all: true }
type Group = Array<{ productId: bigint | null; _count: { _all: number } }>;

function table(rows: Group, tag: string, called: string[]) {
  return {
    groupBy: async () => {
      called.push(tag);
      return rows;
    },
    // 退化保护：任何 findMany({ distinct }) 的写法都会走到这里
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
    // 2 号同时被销售与进货引用：计数相加（1 + 3），不是「命中即停」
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
