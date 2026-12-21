import type { EntryCellError } from './types';

export type ErrorMap = ReadonlyMap<string, string>;

export function errorKey(rowKey: string, key: string): string {
  return `${rowKey}\u0000${key}`;
}

export function buildErrorMap(errors: readonly EntryCellError[] | undefined): ErrorMap {
  const map = new Map<string, string>();
  for (const error of errors ?? []) {
    map.set(errorKey(error.rowKey, error.key), error.message ?? '');
  }
  return map;
}

export function errorOf(
  map: ErrorMap,
  dismissed: ReadonlySet<string>,
  rowKey: string,
  key: string,
): string | undefined {
  const entryKey = errorKey(rowKey, key);
  if (dismissed.has(entryKey)) return undefined;
  if (!map.has(entryKey)) return undefined;
  return map.get(entryKey) ?? '';
}

export function dismissError(
  dismissed: ReadonlySet<string>,
  rowKey: string,
  key: string,
): Set<string> {
  const entryKey = errorKey(rowKey, key);
  if (dismissed.has(entryKey)) return dismissed as Set<string>;
  const next = new Set(dismissed);
  next.add(entryKey);
  return next;
}
