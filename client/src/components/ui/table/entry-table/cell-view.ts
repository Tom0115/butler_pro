import { isBaselineBlank, writeCell, readCell } from './cell';
import type { EntryColumn } from '../core/column';

export function createCellView<Row extends object>(options: {
  isLockedCell: (row: Row, col: EntryColumn<Row>) => boolean;
}) {
  function cellText(row: Row, col: EntryColumn<Row>): string {
    if (isBaselineBlank(col, row)) return '';
    const v = readCell(row, col.key as string);
    return col.format ? col.format(row) : v == null ? '' : String(v);
  }

  function editValue(row: Row, col: EntryColumn<Row>): { value: string | null } {
    const blank = isBaselineBlank(col, row);
    return {
      get value() {
        return blank ? '' : ((readCell(row, col.key as string) as string | null) ?? null);
      },
      set value(v: string | null) {
        writeCell(row, col.key as string, v);
      },
    };
  }

  function displayTitle(row: Row, col: EntryColumn<Row>): string | undefined {
    const text = cellText(row, col);
    if (options.isLockedCell(row, col)) {
      return text ? `${text}\n（由档案带出，不可编辑）` : '由档案带出，不可编辑';
    }
    return text || undefined;
  }

  function isZeroValue(row: Row, col: EntryColumn<Row>): boolean {
    if (!col.warnZero) return false;
    if (isBaselineBlank(col, row)) return false;
    const v = readCell(row, col.key as string);
    return v != null && v !== '' && Number(v) === 0;
  }

  function warnBelowText(row: Row, col: EntryColumn<Row>): string | null {
    if (isBaselineBlank(col, row)) return null;
    return col.warnBelow?.(row) ?? null;
  }

  return { cellText, editValue, displayTitle, isZeroValue, warnBelowText };
}
