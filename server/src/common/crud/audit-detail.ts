export function casAuditDetail(
  before: object,
  row: object,
  changed: readonly string[],
): { changed: string[]; before: Record<string, unknown>; after: Record<string, unknown> } {
  const beforeSnap: Record<string, unknown> = {};
  const afterSnap: Record<string, unknown> = {};
  const beforeRow = before as Record<string, unknown>;
  const afterRow = row as Record<string, unknown>;
  for (const key of changed) {
    beforeSnap[key] = beforeRow[key];
    afterSnap[key] = afterRow[key];
  }
  return { changed: [...changed], before: beforeSnap, after: afterSnap };
}
