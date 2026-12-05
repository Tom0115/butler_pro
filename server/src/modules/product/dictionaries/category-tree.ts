export type CategoryEdge = { id: bigint; parentId: bigint | null };

function buildChildMap(rows: readonly CategoryEdge[]): Map<bigint, bigint[]> {
  const byParent = new Map<bigint, bigint[]>();
  for (const r of rows) {
    if (r.parentId == null) continue;
    const bucket = byParent.get(r.parentId);
    if (bucket) bucket.push(r.id);
    else byParent.set(r.parentId, [r.id]);
  }
  return byParent;
}

function buildParentIndex(rows: readonly CategoryEdge[]): Map<bigint, bigint | null> {
  return new Map(rows.map((r) => [r.id, r.parentId]));
}

export function collectSubtreeIds(rows: readonly CategoryEdge[], rootId: bigint): bigint[] {
  const byParent = buildChildMap(rows);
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

export function categoryDepthOf(rows: readonly CategoryEdge[], id: bigint): number {
  const parentOf = buildParentIndex(rows);
  if (!parentOf.has(id)) return 0;
  const seen = new Set<bigint>([id]);
  let depth = 1;
  let cursor = parentOf.get(id) ?? null;
  while (cursor != null && !seen.has(cursor)) {
    seen.add(cursor);
    depth += 1;
    cursor = parentOf.get(cursor) ?? null;
  }
  return depth;
}

export function categorySubtreeDepthOf(rows: readonly CategoryEdge[], id: bigint): number {
  const byParent = buildChildMap(rows);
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

export function categoryInSubtreeOf(
  rows: readonly CategoryEdge[],
  nodeId: bigint,
  rootId: bigint,
): boolean {
  const parentOf = buildParentIndex(rows);
  const seen = new Set<bigint>();
  let cursor: bigint | null = nodeId;
  while (cursor != null && !seen.has(cursor)) {
    if (cursor === rootId) return true;
    seen.add(cursor);
    cursor = parentOf.get(cursor) ?? null;
  }
  return false;
}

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

export type CategoryEdgeSource = {
  category: {
    findMany(args: {
      select: { id: true; parentId: true };
    }): Promise<CategoryEdge[]>;
  };
};

export async function loadCategorySubtreeIds(
  source: CategoryEdgeSource,
  rootId: bigint,
): Promise<bigint[]> {
  const rows = await source.category.findMany({ select: { id: true, parentId: true } });
  return collectSubtreeIds(rows, rootId);
}
