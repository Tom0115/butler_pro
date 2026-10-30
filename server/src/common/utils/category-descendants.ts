/**
 * 分类树的内存遍历原语（纯函数）。分类总量 <100、层级 ≤5（CATEGORY_MAX_LEVEL），
 * 调用方一次性加载全量 (id, parentId) 后传入，避免"读一层查一次库"的 N 次往返。
 *
 * 2026-10-30 收口：此前服务层 depthOf / subtreeDepthOf / 环上溯各写一套逐层 findUnique
 * 循环（移动一次分类最多 11 次往返），且三套各自把 CATEGORY_MAX_LEVEL 当循环上限——
 * 数据万一成环，深度恒返回 5，永远看不出异常。改为纯函数 + visited 集合：
 * 一次全表读 + 内存计算，成环也只是"走不动了"，不会无限循环。
 */
export type CategoryEdge = { id: bigint; parentId: bigint | null };

// 分类子孙收集（内存 BFS）：返回 rootId 自身 + 全部子孙 id。
// visited 集合必须有：库内万一是环（自挂 parentId=id、A↔B），没有集合时 out 会无限增长——
// 循环是同步的，Node 单线程连定时器都跑不了，所有带分类筛选的请求一起假死到 OOM。
// 应用侧写不出环（建档是新 id、移动有 categoryInSubtreeOf 防环），这道防线针对手工 SQL/
// 历史回填/未来的批量维护入口，5 行换"不会挂掉整个进程"。
// 契约：rootId 不在 rows 里时返回 [rootId]（不是空数组）——下游有 `IN (...)` 直接拼接
// 的使用点（report.service 的 raw SQL 未判 length），改语义须同步补空数组守卫。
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
