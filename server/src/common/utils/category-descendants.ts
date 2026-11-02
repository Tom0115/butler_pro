// 分类树内存遍历原语（纯函数）：调用方一次载入全量 (id,parentId) 避免逐层查库；visited 集合兜环，成环只是走不动、不会无限循环
export type CategoryEdge = { id: bigint; parentId: bigint | null };

// 内存 BFS 收集 rootId + 全部子孙：visited 不可省（同步循环成环会让全进程假死到 OOM）；rootId 不在 rows 也返回 [rootId]，下游直接拼 IN (...)
export function collectDescendantIds<T extends CategoryEdge>(rows: T[], rootId: bigint): bigint[] {
  const byParent = new Map<bigint, bigint[]>();
  for (const r of rows) {
    if (r.parentId == null) continue;
    const bucket = byParent.get(r.parentId);
    if (bucket) bucket.push(r.id);
    else byParent.set(r.parentId, [r.id]);
  }
  const out: bigint[] = [rootId];
  const seen = new Set<bigint>([rootId]);
  for (let i = 0; i < out.length; i++) {
    for (const child of byParent.get(out[i]) ?? []) {
      if (seen.has(child)) continue;
      seen.add(child);
      out.push(child);
    }
  }
  return out;
}

// 节点深度（一级 = 1）：沿父链上溯。id 不在 rows 里返回 0；成环时按已访问集合截断。
export function categoryDepthOf(rows: readonly CategoryEdge[], id: bigint): number {
  const parentOf = new Map<bigint, bigint | null>(rows.map((r) => [r.id, r.parentId]));
  if (!parentOf.has(id)) return 0;
  const seen = new Set<bigint>([id]);
  let depth = 1;
  let cursor = parentOf.get(id) ?? null;
  while (cursor != null && !seen.has(cursor)) {
    seen.add(cursor);
    depth += 1;
    cursor = parentOf.has(cursor) ? (parentOf.get(cursor) ?? null) : null;
  }
  return depth;
}

// 子树相对深度（叶子 = 0）：逐层下探子孙，成环时按已访问集合截断。
export function categorySubtreeDepthOf(rows: readonly CategoryEdge[], id: bigint): number {
  const byParent = new Map<bigint, bigint[]>();
  for (const r of rows) {
    if (r.parentId == null) continue;
    const bucket = byParent.get(r.parentId);
    if (bucket) bucket.push(r.id);
    else byParent.set(r.parentId, [r.id]);
  }
  const seen = new Set<bigint>([id]);
  let frontier: bigint[] = [id];
  let depth = 0;
  while (frontier.length) {
    const next: bigint[] = [];
    for (const cur of frontier) {
      for (const child of byParent.get(cur) ?? []) {
        if (seen.has(child)) continue;
        seen.add(child);
        next.push(child);
      }
    }
    if (!next.length) break;
    depth += 1;
    frontier = next;
  }
  return depth;
}

// nodeId 是否就是 rootId 或它的子孙（防环判定：目标父级在自己的子树里 = 会成环）。
export function categoryInSubtreeOf(
  rows: readonly CategoryEdge[],
  nodeId: bigint,
  rootId: bigint,
): boolean {
  const parentOf = new Map<bigint, bigint | null>(rows.map((r) => [r.id, r.parentId]));
  const seen = new Set<bigint>();
  let cursor: bigint | null = nodeId;
  while (cursor != null && !seen.has(cursor)) {
    if (cursor === rootId) return true;
    seen.add(cursor);
    cursor = parentOf.get(cursor) ?? null;
  }
  return false;
}

// 某父级下当前最大 sortOrder（没有子级返回 null）——缺省追加同级末位的口径源。
export function maxSiblingSortOrder(
  rows: readonly { parentId: bigint | null; sortOrder: number }[],
  parentId: bigint | null,
): number | null {
  let max: number | null = null;
  for (const r of rows) {
    if (r.parentId !== parentId) continue;
    if (max == null || r.sortOrder > max) max = r.sortOrder;
  }
  return max;
}
