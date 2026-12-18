import type { DisplayColumn } from './column';
import type { CellSortValue, SortComparator, SortFnName, TableSorterState } from './types';

export function nextSorterState(current: TableSorterState | null | undefined, key: string): TableSorterState {
  if (!current || current.key !== key || current.order == null) return { key, order: 'asc' };
  if (current.order === 'asc') return { key, order: 'desc' };
  return { key, order: null };
}

const NUMERIC_TEXT_PATTERN = /^-?\d+(\.\d+)?$/;

export const CELL_SORT_FNS: Record<SortFnName, SortComparator> = {
  basic: compareBasic,
  alphanumeric: compareAlphanumeric,
  text: compareText,
};

function compareBasic(a: CellSortValue, b: CellSortValue): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'string' && typeof b === 'string' && NUMERIC_TEXT_PATTERN.test(a) && NUMERIC_TEXT_PATTERN.test(b)) {
    return Number(a) - Number(b);
  }
  return compareText(a, b);
}

function compareText(a: CellSortValue, b: CellSortValue): number {
  const as = a == null ? '' : String(a).toLowerCase();
  const bs = b == null ? '' : String(b).toLowerCase();
  return as < bs ? -1 : as > bs ? 1 : 0;
}

function compareAlphanumeric(a: CellSortValue, b: CellSortValue): number {
  const as = a == null ? '' : String(a);
  const bs = b == null ? '' : String(b);
  return as.localeCompare(bs, undefined, { numeric: true, sensitivity: 'base' });
}

export function sortValueOf<Row extends object>(row: Row, column: DisplayColumn<Row>): CellSortValue {
  if (column.sortValue) return column.sortValue(row);
  return (row as Record<string, unknown>)[column.key] as CellSortValue;
}

function isSortMeaningful(value: CellSortValue): boolean {
  if (value == null) return false;
  if (typeof value === 'number') return Number.isFinite(value);
  return true;
}

export function sortRows<Row extends object>(
  rows: readonly Row[],
  sorter: TableSorterState | null | undefined,
  columns: readonly DisplayColumn<Row>[],
): Row[] {
  if (!sorter || sorter.order == null) return [...rows];
  const column = columns.find((candidate) => candidate.key === sorter.key && candidate.sorter);
  if (!column) return [...rows];
  const compare = typeof column.sortFn === 'function' ? column.sortFn : CELL_SORT_FNS[column.sortFn ?? 'basic'];
  const direction = sorter.order === 'desc' ? -1 : 1;
  return rows
    .map((row, index) => ({ row, index, value: sortValueOf(row, column) }))
    .sort((x, y) => {
      const xEmpty = !isSortMeaningful(x.value);
      const yEmpty = !isSortMeaningful(y.value);
      if (xEmpty && yEmpty) return x.index - y.index;
      if (xEmpty) return 1;
      if (yEmpty) return -1;
      return compare(x.value, y.value) * direction;
    })
    .map((entry) => entry.row);
}
