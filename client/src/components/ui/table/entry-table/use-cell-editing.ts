import { ref, watch, type Ref } from 'vue';
import { sanitizeMoneyInput } from '@/utils/money-input';
import { isBaselineBlank, isBaselineValue, readCell, writeCell } from './cell';
import type { ActiveCell } from './use-active-cell';
import type { TableCellError } from '../core/types';
import type { EntryColumn } from '../core/column';

export interface CellEditingDeps<Row extends object> {
  data: () => Row[];
  visibleColumns: () => EntryColumn<Row>[];
  fixedRows: boolean;
  cellErrors: () => TableCellError[] | undefined;
  cell: {
    activeCell: Ref<ActiveCell<Row> | null>;
    activate: (row: number, col: EntryColumn<Row>) => void;
    clearActive: () => void;
    moveNext: (row: number, key: string) => void;
    movePrev: (row: number, key: string) => void;
    moveVertical: (row: number, key: string, dir: 1 | -1) => void;
    moveAdjacent: (row: number, key: string, dir: 1 | -1) => void;
  };
  suggest: {
    sgOpen: Ref<boolean>;
    onCellInput: (e: Event, row: Row, ri: number, col: EntryColumn<Row>) => void;
    onCellClick: (row: Row, ri: number, col: EntryColumn<Row>) => void;
    onSuggestKeydown: (e: KeyboardEvent) => boolean;
    isSuggestEditing: () => boolean;
    closeSuggest: () => void;
  };
  emitCellChange: (info: { row: Row; index: number; key: string; value: unknown }) => void;
  emitCopyRowAbove: (index: number) => void;
}

export function useCellEditing<Row extends object>(deps: CellEditingDeps<Row>) {
  const { cell, suggest } = deps;

  const liveCellErrors = ref<Record<string, string>>({});
  watch(
    () => deps.cellErrors(),
    (list) => {
      const o: Record<string, string> = {};
      for (const e of list ?? []) o[`${e.row}:${e.key}`] = e.message ?? '';
      liveCellErrors.value = o;
    },
    { immediate: true },
  );
  watch(
    () => deps.data().length,
    () => {
      liveCellErrors.value = {};
    },
  );

  function cellErrorOf(rowIndex: number, key: string): string | undefined {
    const k = `${rowIndex}:${key}`;
    return k in liveCellErrors.value ? liveCellErrors.value[k] || '' : undefined;
  }

  let lastValid = '';
  watch(cell.activeCell, (a) => {
    if (a) lastValid = String(readCell(a.rowObj, a.key) ?? '');
  });

  function sanitizeDecimalInput(e: Event, row: Row, col: EntryColumn<Row>): boolean {
    const el = e.target as HTMLInputElement;
    const s = sanitizeMoneyInput(el.value);
    if (s === '' && el.value !== '') {
      writeCell(row, col.key as string, lastValid);
      el.value = lastValid;
      return false;
    }
    writeCell(row, col.key as string, s);
    if (s !== el.value) el.value = s;
    lastValid = s;
    return true;
  }

  function onCellInput(e: Event, row: Row, ri: number, col: EntryColumn<Row>) {
    if ((e as InputEvent).isComposing) return;
    if (col.inputMode === 'decimal') {
      if (!sanitizeDecimalInput(e, row, col)) return;
    } else {
      writeCell(row, col.key as string, (e.target as HTMLInputElement).value);
    }
    deps.emitCellChange({ row, index: ri, key: col.key as string, value: readCell(row, col.key as string) });
    delete liveCellErrors.value[`${ri}:${col.key as string}`];
    suggest.onCellInput(e, row, ri, col);
    col.onChange?.(row, ri);
  }

  function requestCopyAbove(rowIndex: number) {
    if (rowIndex <= 0) return;
    const cur = deps.data()[rowIndex];
    if (!cur) return;
    const isEmpty = deps.visibleColumns().every((c) => {
      const v = readCell(cur, c.key as string);
      if (v == null || String(v).trim() === '') return true;
      if (isBaselineBlank(c, cur)) return true;
      return isBaselineValue(c, String(v));
    });
    if (!isEmpty) return;
    deps.emitCopyRowAbove(rowIndex);
    for (const k of Object.keys(liveCellErrors.value)) {
      if (k.startsWith(`${rowIndex}:`)) delete liveCellErrors.value[k];
    }
  }

  function onCellKeydown(e: KeyboardEvent, rowIndex: number, col: EntryColumn<Row>) {
    if (e.isComposing) return;
    if (e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && (e.key === 'd' || e.key === 'D')) {
      e.preventDefault();
      if (!deps.fixedRows) requestCopyAbove(rowIndex);
      return;
    }
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (col.suggest && suggest.onSuggestKeydown(e)) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      if (suggest.isSuggestEditing()) return;
      const el = e.target as HTMLInputElement;
      const left = e.key === 'ArrowLeft';
      const hasSel = el.selectionStart !== el.selectionEnd;
      const atEdge = hasSel || el.selectionStart === (left ? 0 : el.value.length);
      if (!atEdge) return;
      e.preventDefault();
      cell.moveAdjacent(rowIndex, col.key as string, left ? -1 : 1);
      return;
    }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      cell.moveVertical(rowIndex, col.key as string, e.key === 'ArrowDown' ? 1 : -1);
      return;
    }
    if (e.key !== 'Enter' && e.key !== 'Tab') return;
    e.preventDefault();
    if (e.shiftKey && e.key === 'Tab') cell.movePrev(rowIndex, col.key as string);
    else cell.moveNext(rowIndex, col.key as string);
  }

  function onCellClick(row: Row, ri: number, col: EntryColumn<Row>) {
    cell.activate(ri, col);
    suggest.onCellClick(row, ri, col);
  }

  function onCellKeydownEscape(e: KeyboardEvent) {
    if (e.isComposing || e.key !== 'Escape') return;
    if (suggest.sgOpen.value) {
      suggest.closeSuggest();
      return;
    }
    cell.clearActive();
  }

  function onCellBlur(e: FocusEvent, rowIndex: number, col: EntryColumn<Row>) {
    if (e.relatedTarget === null && !document.hasFocus()) return;
    const a = cell.activeCell.value;
    if (a && a.row === rowIndex && a.key === (col.key as string)) cell.clearActive();
  }

  return {
    liveCellErrors,
    cellErrorOf,
    onCellInput,
    onCellKeydown,
    onCellClick,
    onCellKeydownEscape,
    onCellBlur,
    requestCopyAbove,
  };
}
