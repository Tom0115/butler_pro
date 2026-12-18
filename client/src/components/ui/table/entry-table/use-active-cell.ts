import { nextTick, ref, shallowRef, toRaw, watch, watchEffect } from 'vue';
import { MONEY_MAX_TEXT } from '@butler/api-contracts';
import { normalizeMoneyBlurValue } from '@/utils/money-input';
import { isStatic, readCell, writeCell } from './cell';
import type { EntryColumn } from '../core/column';

export interface ActiveCell<Row extends object> {
  row: number;
  key: string;
  rowObj: Row;
  restoreValue?: string;
}

export function useActiveCell<Row extends object>(options: {
  rows: () => Row[];
  columns: () => EntryColumn<Row>[];
  canInsertRows?: () => boolean;
  emit: {
    activeCellChange: (cell: { row: number; key: string } | null) => void;
    insertRow: (index: number) => void;
    deleteRow: (index: number) => void;
  };
}) {
  const activeCell = shallowRef<ActiveCell<Row> | null>(null);
  const activeInputEl = ref<HTMLInputElement | null>(null);

  function isLockedOnRow(row: Row, col: EntryColumn<Row>): boolean {
    return !isStatic(col) && !!col.lockedWhen?.(row);
  }

  function isLockedCell(row: Row, col: EntryColumn<Row>): boolean {
    return isLockedOnRow(row, col) && !col.suggest;
  }

  function isSearchEntryCell(row: Row, col: EntryColumn<Row>): boolean {
    return isLockedOnRow(row, col) && !!col.suggest;
  }

  function isActive(row: Row, key: string): boolean {
    const a = activeCell.value;
    return a != null && toRaw(a.rowObj) === toRaw(row) && a.key === key;
  }

  function isActiveRow(row: Row): boolean {
    const a = activeCell.value;
    return a != null && toRaw(a.rowObj) === toRaw(row);
  }

  function navColumnsOf(row: Row): EntryColumn<Row>[] {
    return options.columns().filter((c) => !isStatic(c) && !(c.lockedWhen?.(row) ?? false));
  }

  function rowAt(rowIndex: number): Row {
    return options.rows()[rowIndex] ?? ({} as Row);
  }

  function setActive(row: number, key: string) {
    const rowObj = options.rows()[row];
    if (!rowObj) return;
    const col = options.columns().find((c) => c.key === key);
    if (!col || isLockedCell(rowObj, col)) return;
    const cur = activeCell.value;
    if (cur && cur.row === row && cur.key === key && toRaw(cur.rowObj) === toRaw(rowObj)) return;
    if (cur) {
      commitActive(cur);
      restoreSnapshot(cur);
    }
    activeCell.value = {
      row,
      key,
      rowObj,
      restoreValue: isSearchEntryCell(rowObj, col) ? String(readCell(rowObj, key) ?? '') : undefined,
    };
    options.emit.activeCellChange({ row, key });
  }

  function clearActive() {
    const a = activeCell.value;
    if (!a) return;
    commitActive(a);
    restoreSnapshot(a);
    activeCell.value = null;
    options.emit.activeCellChange(null);
  }

  function restoreSnapshot(a: ActiveCell<Row> | null) {
    if (a && a.restoreValue != null) writeCell(a.rowObj, a.key, a.restoreValue);
  }

  function commitActive(a: ActiveCell<Row>) {
    if (a.restoreValue != null) return;
    const col = options.columns().find((c) => c.key === a.key);
    if (col?.inputMode !== 'decimal') return;
    const raw = String(readCell(a.rowObj, a.key) ?? '');
    const opts = {
      precision: 2,
      min: col.min != null ? String(col.min) : `-${MONEY_MAX_TEXT}`,
      max: col.max != null ? String(col.max) : MONEY_MAX_TEXT,
      minimalDecimal: col.minimalDecimal === true,
    };
    let next: string | null;
    if (raw === '' || !/\d/.test(raw)) {
      if (col.emptyDefault == null) return;
      next = normalizeMoneyBlurValue(col.emptyDefault, opts) ?? col.emptyDefault;
    } else {
      next = normalizeMoneyBlurValue(raw, opts);
    }
    if (next == null || next === raw) return;
    writeCell(a.rowObj, a.key, next);
    col.onChange?.(a.rowObj, a.row);
  }

  function activate(rowIndex: number, col: EntryColumn<Row>) {
    if (isStatic(col)) return;
    setActive(rowIndex, col.key);
  }

  watchEffect(() => {
    const a = activeCell.value;
    if (a && toRaw(options.rows()[a.row]) !== toRaw(a.rowObj)) clearActive();
  });

  async function focusActive() {
    await nextTick();
    const el = activeInputEl.value;
    el?.focus();
    el?.select();
  }

  function setActiveInputEl(el: unknown, row: number, key: string) {
    const a = activeCell.value;
    if (!a) {
      activeInputEl.value = null;
      return;
    }
    if (a.row === row && a.key === key) {
      activeInputEl.value = (el as HTMLInputElement | null) ?? null;
    }
  }

  watch(activeCell, () => {
    void focusActive();
  });

  function moveNext(rowIndex: number, key: string) {
    const cols = navColumnsOf(rowAt(rowIndex));
    const idx = cols.findIndex((c) => c.key === key);
    const next = cols[idx + 1];
    if (next) {
      setActive(rowIndex, next.key);
      return;
    }
    if (rowIndex + 1 < options.rows().length) {
      const headKey = navColumnsOf(rowAt(rowIndex + 1))[0]?.key;
      if (headKey) setActive(rowIndex + 1, headKey);
      return;
    }
    requestInsert(options.rows().length);
  }

  function movePrev(rowIndex: number, key: string) {
    const cols = navColumnsOf(rowAt(rowIndex));
    const idx = cols.findIndex((c) => c.key === key);
    const prev = idx >= 0 ? cols[idx - 1] : cols[cols.length - 1];
    if (prev) {
      setActive(rowIndex, prev.key);
      return;
    }
    if (rowIndex > 0) {
      const tail = navColumnsOf(rowAt(rowIndex - 1));
      const tailKey = tail[tail.length - 1]?.key;
      if (tailKey) setActive(rowIndex - 1, tailKey);
    }
  }

  function moveVertical(rowIndex: number, key: string, delta: 1 | -1) {
    const rows = options.rows();
    for (let r = rowIndex + delta; r >= 0 && r < rows.length; r += delta) {
      if (navColumnsOf(rowAt(r)).some((c) => c.key === key)) {
        setActive(r, key);
        return;
      }
    }
  }

  function moveAdjacent(rowIndex: number, key: string, delta: 1 | -1) {
    const cols = navColumnsOf(rowAt(rowIndex));
    const idx = cols.findIndex((c) => c.key === key);
    const target = delta > 0 ? cols[idx + 1] : idx >= 0 ? cols[idx - 1] : cols[cols.length - 1];
    if (target) setActive(rowIndex, target.key);
  }

  function requestInsert(index: number) {
    if (options.canInsertRows && !options.canInsertRows()) return;
    const before = options.rows().length;
    options.emit.insertRow(index);
    const key = navColumnsOf(rowAt(index))[0]?.key;
    if (key && options.rows().length > before) setActive(index, key);
  }

  function requestDelete(index: number) {
    options.emit.deleteRow(index);
  }

  return {
    activeCell,
    activeInputEl,
    isActive,
    isActiveRow,
    isLockedCell,
    navColumnsOf,
    setActive,
    clearActive,
    activate,
    setActiveInputEl,
    moveNext,
    movePrev,
    moveVertical,
    moveAdjacent,
    requestInsert,
    requestDelete,
  };
}
