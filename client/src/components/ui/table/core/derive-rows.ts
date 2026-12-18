export function pageCountOf(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(total / Math.max(1, pageSize)));
}

export function clampPage(page: number, total: number, pageSize: number): number {
  return Math.min(Math.max(1, page), pageCountOf(total, pageSize));
}

export function slicePage<T>(rows: readonly T[], page: number, pageSize: number): T[] {
  if (pageSize <= 0) return [...rows];
  const effectivePage = clampPage(page, rows.length, pageSize);
  const start = (effectivePage - 1) * pageSize;
  return rows.slice(start, start + pageSize);
}
