import { MONEY_MAX_TEXT } from '@butler/api-contracts';
import { normalizeMoneyBlurValue, sanitizeMoneyInput } from '@/utils/money-input';
import type { EntryColumn } from './types';

export function readCell<Row extends object>(row: Row, key: string): unknown {
  return (row as Record<string, unknown>)[key];
}

export function rawCellText<Row extends object>(row: Row, key: string): string {
  const value = readCell(row, key);
  return value == null ? '' : String(value);
}

export function isColumnEditable<Row extends object>(
  row: Row,
  column: EntryColumn<Row>,
): boolean {
  if (column.slot != null || column.editable === false) return false;
  if (column.lockedWhen?.(row)) return column.suggest != null;
  return true;
}

export function isLockedCell<Row extends object>(
  row: Row,
  column: EntryColumn<Row>,
): boolean {
  if (column.slot != null || column.editable === false) return false;
  return Boolean(column.lockedWhen?.(row)) && column.suggest == null;
}

export function isReplaceMode<Row extends object>(
  row: Row,
  column: EntryColumn<Row>,
): boolean {
  if (column.slot != null || column.editable === false) return false;
  return Boolean(column.lockedWhen?.(row)) && column.suggest != null;
}

export function isDisplayBlank<Row extends object>(
  row: Row,
  column: EntryColumn<Row>,
): boolean {
  return column.blankWhen?.(row) === true;
}

export function isBaselineValue<Row extends object>(
  column: EntryColumn<Row>,
  text: string,
): boolean {
  if (column.emptyDefault == null) return false;
  const trimmed = text.trim();
  if (trimmed === '') return false;
  const base = Number(column.emptyDefault);
  return Number.isNaN(base)
    ? trimmed === String(column.emptyDefault).trim()
    : Number(trimmed) === base;
}

export function cellText<Row extends object>(
  row: Row,
  column: EntryColumn<Row>,
): string {
  if (isDisplayBlank(row, column)) return '';
  if (column.format) return column.format(row) ?? '';
  return rawCellText(row, column.key as string);
}

export function editText<Row extends object>(
  row: Row,
  column: EntryColumn<Row>,
): string {
  if (isDisplayBlank(row, column)) return '';
  return rawCellText(row, column.key as string);
}

export function isZeroValue<Row extends object>(
  row: Row,
  column: EntryColumn<Row>,
): boolean {
  if (!column.warnZero || isDisplayBlank(row, column)) return false;
  const value = readCell(row, column.key as string);
  return value != null && value !== '' && Number(value) === 0;
}

export function warnBelowText<Row extends object>(
  row: Row,
  column: EntryColumn<Row>,
): string | null {
  if (isDisplayBlank(row, column)) return null;
  return column.warnBelow?.(row) ?? null;
}

export function lockedHintText<Row extends object>(
  row: Row,
  column: EntryColumn<Row>,
): string {
  const hint = column.lockedHint;
  if (typeof hint === 'function') return hint(row);
  return hint ?? '由档案带出，不可编辑';
}

export function displayTitle<Row extends object>(
  row: Row,
  column: EntryColumn<Row>,
): string | undefined {
  const text = cellText(row, column);
  if (isLockedCell(row, column)) {
    const hint = lockedHintText(row, column);
    return text ? `${text}\n（${hint}）` : hint;
  }
  return text || undefined;
}

export function isRowBlank<Row extends object>(
  row: Row,
  columns: readonly EntryColumn<Row>[],
): boolean {
  for (const column of columns) {
    const raw = rawCellText(row, column.key as string);
    if (raw === '') continue;
    if (isDisplayBlank(row, column)) continue;
    if (isBaselineValue(column, raw)) continue;
    return false;
  }
  return true;
}

export function allowsNegative<Row extends object>(
  column: EntryColumn<Row>,
): boolean {
  if (column.min == null) return true;
  const value = Number(column.min);
  return Number.isFinite(value) && value < 0;
}

export function sanitizeEntryInput<Row extends object>(
  column: EntryColumn<Row>,
  raw: string,
): string {
  if ((column.inputMode ?? 'text') !== 'decimal') return raw;
  const sanitized = sanitizeMoneyInput(raw);
  return allowsNegative(column) ? sanitized : sanitized.replace(/-/g, '');
}

export function normalizeEntryCommit<Row extends object>(
  column: EntryColumn<Row>,
  draft: string,
): string {
  if ((column.inputMode ?? 'text') !== 'decimal') return draft;
  const options = {
    precision: 2,
    min: column.min != null ? String(column.min) : `-${MONEY_MAX_TEXT}`,
    max: column.max != null ? String(column.max) : MONEY_MAX_TEXT,
    minimalDecimal: column.minimalDecimal === true,
  };
  if (draft.trim() === '' || !/\d/.test(draft)) {
    if (column.emptyDefault == null) return '';
    return normalizeMoneyBlurValue(column.emptyDefault, options) ?? column.emptyDefault;
  }
  const normalized = normalizeMoneyBlurValue(draft, options);
  return normalized ?? draft;
}
