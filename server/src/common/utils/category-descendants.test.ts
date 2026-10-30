import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  categoryDepthOf,
  categoryInSubtreeOf,
  categorySubtreeDepthOf,
  collectDescendantIds,
  maxSiblingSortOrder,
} from './category-descendants.js';

/**
 * 分类树纯函数单测（不起服务、不连库）。这几个函数是商品/库存/盘点/报表四条读路径
 * 共用的唯一实现，出错的表现是"整条链路假死"或"静默空表"——桩式服务单测覆盖不到，
 * 因为它的 rows 永远是合法树，成环根本构造不到服务层。
 *
 * 四条不变量：
 * 1. collectDescendantIds 在环上必须终止（自挂 / A↔B / 长环），且每个 id 只出现一次；
 * 2. rootId 不在 rows 里时仍返回 [rootId]（契约，见函数注释）——下游有裸拼 IN (...) 的点；
 * 3. 深度函数遇环按 visited 截断，不返回"看起来正常"的假深度，更不能无限上溯；
 * 4. 防环判定 categoryInSubtreeOf 把自身也算在子树里（自挂是它的特例）。
 */

type Edge = { id: bigint; parentId: bigint | null };

function row(id: number, parentId: number | null): Edge {
  return { id: BigInt(id), parentId: parentId == null ? null : BigInt(parentId) };
}

/** 1 一级 → 2、3 二级 → 4 三级 */
const TREE: Edge[] = [row(1, null), row(2, 1), row(3, 1), row(4, 2)];

/** 自挂：1 的父级是 1 自己 */
const SELF_LOOP: Edge[] = [row(1, 1), row(2, 1)];

/** A↔B：1 的父级是 2，2 的父级是 1 */
const MUTUAL: Edge[] = [row(1, 2), row(2, 1)];

/** 长环 1 → 2 → 3 → 1，并挂一个环外子节点 5 */
const LONG_CYCLE: Edge[] = [row(1, 3), row(2, 1), row(3, 2), row(5, 2)];

function assertNoDuplicate(ids: readonly bigint[]): void {
  assert.equal(new Set(ids).size, ids.length, `结果有重复 id：${ids.join(',')}`);
}

describe('collectDescendantIds', () => {
  it('正常树：自身 + 全部子孙，按父子顺序展开', () => {
    assert.deepEqual(collectDescendantIds(TREE, 1n), [1n, 2n, 3n, 4n]);
  });

  it('只取子树：不带上层与旁支', () => {
    assert.deepEqual(collectDescendantIds(TREE, 2n), [2n, 4n]);
  });

  it('叶子节点：只返回自身', () => {
    assert.deepEqual(collectDescendantIds(TREE, 4n), [4n]);
  });

  it('自挂（parentId = id）：终止且每个 id 只出现一次', () => {
    const ids = collectDescendantIds(SELF_LOOP, 1n);
    assert.deepEqual(ids, [1n, 2n]);
    assertNoDuplicate(ids);
  });

  it('A↔B 互挂：终止，不把自己当自己的子孙再收一遍', () => {
    const ids = collectDescendantIds(MUTUAL, 1n);
    assert.deepEqual(ids, [1n, 2n]);
    assertNoDuplicate(ids);
  });

  it('长环 1→2→3→1：终止，环外子节点照样收进来', () => {
    // 展开顺序：2 → 3、5 → 3 的子节点 1 → 1 的子节点 2（已访问，跳过）
    const ids = collectDescendantIds(LONG_CYCLE, 2n);
    assert.deepEqual(ids, [2n, 3n, 5n, 1n]);
    assertNoDuplicate(ids);
  });

  it('从环外节点出发也提前收敛（不会沿环无限展开）', () => {
    const ids = collectDescendantIds(LONG_CYCLE, 5n);
    assert.deepEqual(ids, [5n]);
  });

  it('rootId 不在 rows 里 → 返回 [rootId]（契约：下游有裸拼 IN (...) 的调用点）', () => {
    assert.deepEqual(collectDescendantIds(TREE, 404n), [404n]);
    assert.deepEqual(collectDescendantIds([], 404n), [404n]);
  });

  it('不受 CATEGORY_MAX_LEVEL 限制：深链按真实结构展开（这里是 60 层）', () => {
    const deep: Edge[] = Array.from({ length: 60 }, (_, i) => row(i + 1, i === 0 ? null : i));
    const ids = collectDescendantIds(deep, 1n);
    assert.equal(ids.length, 60);
    assertNoDuplicate(ids);
  });
});

describe('categoryDepthOf', () => {
  it('一级 = 1，三级 = 3', () => {
    assert.equal(categoryDepthOf(TREE, 1n), 1);
    assert.equal(categoryDepthOf(TREE, 4n), 3);
  });

  it('id 不在 rows 里 → 0', () => {
    assert.equal(categoryDepthOf(TREE, 404n), 0);
  });

  it('自挂 → 1（按已访问集合截断，不无限上溯）', () => {
    assert.equal(categoryDepthOf(SELF_LOOP, 1n), 1);
  });

  it('A↔B → 2（走一圈就停，不返回死循环）', () => {
    assert.equal(categoryDepthOf(MUTUAL, 1n), 2);
  });
});

describe('categorySubtreeDepthOf', () => {
  it('叶子 = 0，一级 = 2（1→2→4）', () => {
    assert.equal(categorySubtreeDepthOf(TREE, 4n), 0);
    assert.equal(categorySubtreeDepthOf(TREE, 1n), 2);
  });

  it('A↔B → 1（成环时截断，不当成无限深）', () => {
    assert.equal(categorySubtreeDepthOf(MUTUAL, 1n), 1);
  });

  it('id 不在 rows 里 → 0', () => {
    assert.equal(categorySubtreeDepthOf(TREE, 404n), 0);
  });
});

describe('categoryInSubtreeOf', () => {
  it('子孙命中、反向不命中', () => {
    assert.equal(categoryInSubtreeOf(TREE, 4n, 2n), true);
    assert.equal(categoryInSubtreeOf(TREE, 2n, 4n), false);
  });

  it('自身算在子树里（移动到自己 → 成环）', () => {
    assert.equal(categoryInSubtreeOf(TREE, 3n, 3n), true);
  });

  it('环外节点不误判，且不会沿环无限上溯', () => {
    assert.equal(categoryInSubtreeOf(MUTUAL, 1n, 99n), false);
    assert.equal(categoryInSubtreeOf(MUTUAL, 1n, 2n), true);
  });
});

describe('maxSiblingSortOrder', () => {
  const withSort = [
    { parentId: null as bigint | null, sortOrder: 5 },
    { parentId: null as bigint | null, sortOrder: 9 },
    { parentId: 1n, sortOrder: 99 },
  ];

  it('一级（parentId = null）取同级最大，忽略其他父级', () => {
    assert.equal(maxSiblingSortOrder(withSort, null), 9);
  });

  it('具体父级只看它的子级', () => {
    assert.equal(maxSiblingSortOrder(withSort, 1n), 99);
  });

  it('没有同级 / 空表 → null（调用方据此落到 1）', () => {
    assert.equal(maxSiblingSortOrder(withSort, 404n), null);
    assert.equal(maxSiblingSortOrder([], null), null);
  });
});
