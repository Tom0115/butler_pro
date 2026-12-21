import { isColumnEditable } from './cell-value';
import type { EntryColumn } from './types';

export interface EntryCellRef {
  rowKey: string;
  key: string;
}

export interface NavTable<Row extends object> {
  rows: readonly Row[];
  rowKeys: readonly string[];
  columns: readonly EntryColumn<Row>[];
}

export interface KeyLike {
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
}

export interface KeyContext {
  suggestOpen: boolean;
  suggestBusy: boolean;
  selectionStart: number;
  selectionEnd: number;
  valueLength: number;
}

export type KeyAction =
  | { type: 'none' }
  | { type: 'suggest-next' }
  | { type: 'suggest-prev' }
  | { type: 'suggest-submit'; reverse: boolean }
  | { type: 'move-next'; append: boolean }
  | { type: 'move-prev' }
  | { type: 'vertical'; delta: 1 | -1 }
  | { type: 'horizontal'; delta: 1 | -1 }
  | { type: 'copy-above' }
  | { type: 'escape' };

export function navColumnsOf<Row extends object>(
  row: Row,
  columns: readonly EntryColumn<Row>[],
): EntryColumn<Row>[] {
  return columns.filter((column) => isColumnEditable(row, column));
}

export function nextCell<Row extends object>(
  table: NavTable<Row>,
  current: EntryCellRef,
): EntryCellRef | null {
  const rowIndex = table.rowKeys.indexOf(current.rowKey);
  if (rowIndex < 0) return null;
  const columns = navColumnsOf(table.rows[rowIndex]!, table.columns);
  const columnIndex = columns.findIndex((column) => column.key === current.key);
  if (columnIndex < 0) return null;
  const next = columns[columnIndex + 1];
  if (next) return { rowKey: current.rowKey, key: next.key as string };
  for (let index = rowIndex + 1; index < table.rows.length; index += 1) {
    const nextColumns = navColumnsOf(table.rows[index]!, table.columns);
    if (nextColumns.length > 0) {
      return { rowKey: table.rowKeys[index]!, key: nextColumns[0]!.key as string };
    }
  }
  return null;
}

export function prevCell<Row extends object>(
  table: NavTable<Row>,
  current: EntryCellRef,
): EntryCellRef | null {
  const rowIndex = table.rowKeys.indexOf(current.rowKey);
  if (rowIndex < 0) return null;
  const columns = navColumnsOf(table.rows[rowIndex]!, table.columns);
  const columnIndex = columns.findIndex((column) => column.key === current.key);
  if (columnIndex < 0) return null;
  const prev = columns[columnIndex - 1];
  if (prev) return { rowKey: current.rowKey, key: prev.key as string };
  for (let index = rowIndex - 1; index >= 0; index -= 1) {
    const prevColumns = navColumnsOf(table.rows[index]!, table.columns);
    if (prevColumns.length > 0) {
      return {
        rowKey: table.rowKeys[index]!,
        key: prevColumns[prevColumns.length - 1]!.key as string,
      };
    }
  }
  return null;
}

export function verticalCell<Row extends object>(
  table: NavTable<Row>,
  current: EntryCellRef,
  delta: 1 | -1,
): EntryCellRef | null {
  const rowIndex = table.rowKeys.indexOf(current.rowKey);
  if (rowIndex < 0) return null;
  const column = table.columns.find((candidate) => candidate.key === current.key);
  if (!column) return null;
  for (
    let index = rowIndex + delta;
    index >= 0 && index < table.rows.length;
    index += delta
  ) {
    const row = table.rows[index]!;
    if (isColumnEditable(row, column)) {
      return { rowKey: table.rowKeys[index]!, key: current.key };
    }
  }
  return null;
}

export function horizontalCell<Row extends object>(
  table: NavTable<Row>,
  current: EntryCellRef,
  delta: 1 | -1,
): EntryCellRef | null {
  const rowIndex = table.rowKeys.indexOf(current.rowKey);
  if (rowIndex < 0) return null;
  const columns = navColumnsOf(table.rows[rowIndex]!, table.columns);
  const columnIndex = columns.findIndex((column) => column.key === current.key);
  if (columnIndex < 0) return null;
  const target = columns[columnIndex + delta];
  if (!target) return null;
  return { rowKey: current.rowKey, key: target.key as string };
}

export function firstEditableColumn<Row extends object>(
  row: Row,
  columns: readonly EntryColumn<Row>[],
): string | null {
  return (navColumnsOf(row, columns)[0]?.key as string | undefined) ?? null;
}

export function resolveKeyAction(event: KeyLike, context: KeyContext): KeyAction {
  if (event.altKey) return { type: 'none' };
  if (event.ctrlKey || event.metaKey) {
    if (!event.shiftKey && event.key.toLowerCase() === 'd') return { type: 'copy-above' };
    return { type: 'none' };
  }
  if (event.key === 'Escape') return { type: 'escape' };
  if (context.suggestOpen || context.suggestBusy) {
    if (event.key === 'ArrowDown') return { type: 'suggest-next' };
    if (event.key === 'ArrowUp') return { type: 'suggest-prev' };
    if (event.key === 'Enter') return { type: 'suggest-submit', reverse: false };
    if (event.key === 'Tab') return { type: 'suggest-submit', reverse: event.shiftKey };
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') return { type: 'none' };
  }
  if (event.key === 'Enter') return { type: 'move-next', append: true };
  if (event.key === 'Tab') {
    return event.shiftKey ? { type: 'move-prev' } : { type: 'move-next', append: false };
  }
  if (event.key === 'ArrowUp') return { type: 'vertical', delta: -1 };
  if (event.key === 'ArrowDown') return { type: 'vertical', delta: 1 };
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    if (event.shiftKey) return { type: 'none' };
    const hasSelection = context.selectionStart !== context.selectionEnd;
    if (event.key === 'ArrowLeft' && (hasSelection || context.selectionStart === 0)) {
      return { type: 'horizontal', delta: -1 };
    }
    if (
      event.key === 'ArrowRight' &&
      (hasSelection || context.selectionStart >= context.valueLength)
    ) {
      return { type: 'horizontal', delta: 1 };
    }
    return { type: 'none' };
  }
  return { type: 'none' };
}
