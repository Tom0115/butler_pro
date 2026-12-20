import type { TableActiveCell } from './types';

export function isSameActiveCell(
  current: TableActiveCell | null,
  rowKey: string,
  columnKey: string,
): boolean {
  return current !== null && current.rowKey === rowKey && current.columnKey === columnKey;
}

export function activeCellStillVisible(
  current: TableActiveCell | null,
  rowKeys: readonly string[],
  columnKeys: readonly string[],
): boolean {
  if (current === null) return true;
  return rowKeys.includes(current.rowKey) && columnKeys.includes(current.columnKey);
}
