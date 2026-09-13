/**
 * 分类子孙收集（纯函数，内存 BFS）：返回 rootId 自身 + 全部子孙 id。
 * 分类总量 <100、层级 ≤5（CATEGORY_MAX_LEVEL），调用方一次性加载全量 (id, parentId) 后传入。
 */
export function collectDescendantIds<T extends { id: bigint; parentId: bigint | null }>(
  rows: T[],
  rootId: bigint,
): bigint[] {
  const byParent = new Map<bigint, bigint[]>();
  for (const r of rows) {
    if (r.parentId == null) continue;
    const bucket = byParent.get(r.parentId);
    if (bucket) bucket.push(r.id);
    else byParent.set(r.parentId, [r.id]);
  }
  const out: bigint[] = [rootId];
  for (let i = 0; i < out.length; i++) {
    for (const child of byParent.get(out[i]) ?? []) out.push(child);
  }
  return out;
}
