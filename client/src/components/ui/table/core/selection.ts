import type { RowKeySelector } from './types';

export function rowKeyOf<Row>(row: Row, rowKey: RowKeySelector<Row> | undefined, index: number): string {
  if (rowKey == null) return String(index);
  if (typeof rowKey === 'function') return rowKey(row, index);
  return String((row as Record<string, unknown>)[rowKey]);
}

export function rowKeysOf<Row>(rows: readonly Row[], rowKey: RowKeySelector<Row> | undefined): string[] {
  return rows.map((row, index) => rowKeyOf(row, rowKey, index));
}

export function toggleKey(keys: readonly string[], key: string): string[] {
  return keys.includes(key) ? keys.filter((candidate) => candidate !== key) : [...keys, key];
}

export function mergeKeys(selected: readonly string[], incoming: readonly string[]): string[] {
  const merged = [...selected];
  for (const key of incoming) if (!merged.includes(key)) merged.push(key);
  return merged;
}

export function removeKeys(selected: readonly string[], doomed: readonly string[]): string[] {
  const doomedSet = new Set(doomed);
  return selected.filter((key) => !doomedSet.has(key));
}

export function pruneSelection(selected: readonly string[], present: ReadonlySet<string>): string[] {
  return selected.filter((key) => present.has(key));
}

export type PageSelectionPhase = 'all' | 'some' | 'none';

export function pageSelectionPhase(pageKeys: readonly string[], selected: ReadonlySet<string>): PageSelectionPhase {
  if (pageKeys.length === 0) return 'none';
  let hits = 0;
  for (const key of pageKeys) if (selected.has(key)) hits += 1;
  if (hits === 0) return 'none';
  return hits === pageKeys.length ? 'all' : 'some';
}
