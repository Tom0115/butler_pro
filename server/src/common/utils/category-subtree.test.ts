import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { loadCategorySubtreeIds, type CategoryEdgeSource } from './category-subtree.js';

/**
 * 子树解析入口的桩测（不起服务、不连库）。
 *
 * 这个函数是商品列表 / 库存列表 / 盘点建单 / 报表四条读路径的唯一取数口，但它自身
 * 只做两件事：按固定投影读全量边、交给 collectDescendantIds 展开。真正要锁住的是
 * 三件容易在后续改动里丢掉的事：
 * 1. 只读 (id, parentId) 两列（多读一列就是白白多传 <100 行数据，也容易让人以为这里能拿 name）；
 * 2. 每次调用只查一次库（不许退化成逐层查）；
 * 3. "非空"契约——rootId 恒在结果里，哪怕库里没这一行，否则报表侧裸拼的 IN (...) 会变语法错。
 */

function fakeSource(rows: Array<{ id: bigint; parentId: bigint | null }>) {
  const calls: Array<unknown> = [];
  const source = {
    category: {
      findMany: async (args: unknown) => {
        calls.push(args);
        return rows;
      },
    },
  } as unknown as CategoryEdgeSource;
  return { source, calls };
}

describe('loadCategorySubtreeIds', () => {
  it('只读 id + parentId 两列，且一次调用只查一次库', async () => {
    const { source, calls } = fakeSource([]);
    await loadCategorySubtreeIds(source, 1n);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], { select: { id: true, parentId: true } });
  });

  it('返回分类自身 + 全部子孙（多级）', async () => {
    const { source } = fakeSource([
      { id: 1n, parentId: null },
      { id: 2n, parentId: 1n },
      { id: 3n, parentId: 2n },
      { id: 4n, parentId: null },
    ]);
    const ids = await loadCategorySubtreeIds(source, 1n);
    assert.deepEqual(ids, [1n, 2n, 3n]);
  });

  it('叶子返回自身', async () => {
    const { source } = fakeSource([
      { id: 1n, parentId: null },
      { id: 2n, parentId: 1n },
    ]);
    assert.deepEqual(await loadCategorySubtreeIds(source, 2n), [2n]);
  });

  it('rootId 不在库里也返回 [rootId]（下游裸拼 IN (...) 依赖这条）', async () => {
    const { source } = fakeSource([{ id: 1n, parentId: null }]);
    assert.deepEqual(await loadCategorySubtreeIds(source, 404n), [404n]);
  });

  it('空表同样不返回空数组', async () => {
    const { source } = fakeSource([]);
    assert.deepEqual(await loadCategorySubtreeIds(source, 7n), [7n]);
  });

  it('库内成环（自挂 + A↔B）时终止且不重复', async () => {
    const { source } = fakeSource([
      { id: 1n, parentId: 2n },
      { id: 2n, parentId: 1n },
      { id: 3n, parentId: 3n },
    ]);
    assert.deepEqual(await loadCategorySubtreeIds(source, 1n), [1n, 2n]);
    assert.deepEqual(await loadCategorySubtreeIds(source, 3n), [3n]);
  });
});
