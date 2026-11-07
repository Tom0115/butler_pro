import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { loadCategorySubtreeIds, type CategoryEdgeSource } from './category-subtree.js';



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
