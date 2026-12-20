import { computed, ref, type ComputedRef, type Ref } from 'vue';
import { emptyTableState, resolveVisibleKeys } from './columns';
import {
  clearTableState,
  loadTableState,
  resolveStorage,
  sanitizeTableState,
  saveTableState,
} from './storage';
import type { DataTableColumn, DataTablePanelColumn } from './types';

export interface TableColumnsState {
  widths: Ref<Record<string, number>>;
  visibility: Ref<Record<string, boolean>>;
  visibleKeys: ComputedRef<Set<string>>;
  panelColumns: ComputedRef<DataTablePanelColumn[]>;
  canReset: ComputedRef<boolean>;
  setWidth: (key: string, width: number) => void;
  resetWidth: (key: string) => void;
  toggleColumn: (key: string) => void;
  resetColumns: () => void;
}

export function useTableColumns<Row extends object>(options: {
  columns: () => readonly DataTableColumn<Row>[];
  persistenceKey?: string;
}): TableColumnsState {
  const storage = resolveStorage();
  const persistenceKey = options.persistenceKey;
  const initial = persistenceKey
    ? sanitizeTableState(loadTableState(storage, persistenceKey), options.columns())
    : emptyTableState();
  const widths = ref<Record<string, number>>(initial.widths);
  const visibility = ref<Record<string, boolean>>(initial.visibility);

  function persist(): void {
    if (!persistenceKey) return;
    saveTableState(
      storage,
      persistenceKey,
      sanitizeTableState(
        { widths: widths.value, visibility: visibility.value },
        options.columns(),
      ),
    );
  }

  const visibleKeys = computed(() => resolveVisibleKeys(options.columns(), visibility.value));

  const panelColumns = computed<DataTablePanelColumn[]>(() => {
    const keys = visibleKeys.value;
    return options.columns().map((column) => {
      const key = String(column.key);
      return {
        key,
        title: column.title,
        visible: keys.has(key),
        hideable: column.hideable !== false,
      };
    });
  });

  const canReset = computed(
    () => Object.keys(widths.value).length > 0 || Object.keys(visibility.value).length > 0,
  );

  function setWidth(key: string, width: number): void {
    widths.value = { ...widths.value, [key]: width };
    persist();
  }

  function resetWidth(key: string): void {
    if (!(key in widths.value)) return;
    const next = { ...widths.value };
    delete next[key];
    widths.value = next;
    persist();
  }

  function toggleColumn(key: string): void {
    const target = options.columns().find((column) => String(column.key) === key);
    if (!target || target.hideable === false) return;
    const visible = visibleKeys.value;
    const currentlyVisible = visible.has(key);
    if (currentlyVisible && visible.size <= 1) return;
    visibility.value = { ...visibility.value, [key]: !currentlyVisible };
    persist();
  }

  function resetColumns(): void {
    widths.value = {};
    visibility.value = {};
    if (persistenceKey) clearTableState(storage, persistenceKey);
  }

  return {
    widths,
    visibility,
    visibleKeys,
    panelColumns,
    canReset,
    setWidth,
    resetWidth,
    toggleColumn,
    resetColumns,
  };
}
