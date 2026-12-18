import type { EntryColumn } from '../core/column';
import type { ColumnAlign } from '../core/types';

export function writeCell<Row extends object>(row: Row, key: string, value: unknown): void {
  (row as Record<string, unknown>)[key] = value;
}

export function readCell<Row extends object>(row: Row, key: string): unknown {
  return (row as Record<string, unknown>)[key];
}

const ALIGN_CLASS = { left: undefined, center: 'ta-center', right: 'ta-right' } as const;

export function alignClass(align?: ColumnAlign): string | undefined {
  return ALIGN_CLASS[align ?? 'left'];
}

export function cssWidth(width?: number | string): string | undefined {
  return typeof width === 'number' ? `${width}px` : width || undefined;
}

export function isStatic<Row extends object>(col: EntryColumn<Row>): boolean {
  return col.editable === false || !!col.slot;
}

export function isBaselineValue(col: { emptyDefault?: string }, v: string): boolean {
  if (col.emptyDefault == null) return false;
  const t = v.trim();
  if (t === '') return false;
  const base = Number(col.emptyDefault);
  return Number.isNaN(base) ? t === String(col.emptyDefault).trim() : Number(t) === base;
}

export function isBaselineBlank<Row extends object>(col: EntryColumn<Row>, row: Row): boolean {
  if (!col.baselineBlankWhen?.(row)) return false;
  return isBaselineValue(col, String(readCell(row, col.key as string) ?? ''));
}
