import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { findReferencedProductIds } from './product-reference.js';

// 商品引用口径的唯一实现（2026-11-04）：单删/批删共用，四类单据明细全覆盖。
// 这里锁「四张表都查、可空引用（自定义行 product_id = null）不误判、空入参不发查询」——
// 漏掉任一张表，那一类单据就会在商品删除时失去应用层保护（只剩 FK 的泛化 409）。
type RefDb = Parameters<typeof findReferencedProductIds>[0];

describe('findReferencedProductIds', () => {
  it('覆盖销售 / 进货 / 退货 / 盘点四类明细', async () => {
    const called: string[] = [];
    const db = {
      salesOrderItem: {
        findMany: async () => {
          called.push('sales');
          return [{ productId: 1n }, { productId: 2n }];
        },
      },
      purchaseItem: {
        findMany: async () => {
          called.push('purchase');
          return [{ productId: 2n }, { productId: 3n }];
        },
      },
      saleReturnItem: {
        findMany: async () => {
          called.push('returns');
          return [{ productId: 3n }, { productId: 4n }];
        },
      },
      stocktakingItem: {
        findMany: async () => {
          called.push('stocktakes');
          return [{ productId: 4n }, { productId: 5n }];
        },
      },
    };

    const refs = await findReferencedProductIds(db as unknown as RefDb, [1n, 2n, 3n, 4n, 5n]);

    assert.deepEqual(called.sort(), ['purchase', 'returns', 'sales', 'stocktakes']);
    assert.deepEqual([...refs].sort((a, b) => Number(a - b)), [1n, 2n, 3n, 4n, 5n]);
  });

  it('product_id 为 null 的自定义行不计入引用集合', async () => {
    const db = {
      salesOrderItem: { findMany: async () => [{ productId: null }, { productId: 9n }] },
      purchaseItem: { findMany: async () => [] },
      saleReturnItem: { findMany: async () => [{ productId: null }] },
      stocktakingItem: { findMany: async () => [] },
    };
    const refs = await findReferencedProductIds(db as unknown as RefDb, [9n, 10n]);
    assert.deepEqual([...refs], [9n]);
  });

  it('空入参不发任何查询（批量删除全跳过时不白跑四张表）', async () => {
    let calls = 0;
    const db = {
      salesOrderItem: { findMany: async () => void (calls += 1) },
      purchaseItem: { findMany: async () => void (calls += 1) },
      saleReturnItem: { findMany: async () => void (calls += 1) },
      stocktakingItem: { findMany: async () => void (calls += 1) },
    };
    const refs = await findReferencedProductIds(db as unknown as RefDb, []);
    assert.equal(refs.size, 0);
    assert.equal(calls, 0);
  });
});
