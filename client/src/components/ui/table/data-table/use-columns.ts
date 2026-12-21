import { computed, ref, watch, type ComputedRef, type Ref } from 'vue';
import {
  emptyTableState,
  isFlexColumn,
  resolveVisibleKeys,
  toggleVisibilityOverrides,
} from './columns';
import {
  clearTableState,
  loadTableState,
  resolveStorage,
  sanitizeTableState,
  saveTableState,
} from './storage';
import type { TablePanelColumn } from '../shared/column-settings-types';
import type { DataTableColumn } from './types';

export interface TableColumnsState {
  widths: Ref<Record<string, number>>;
  visibility: Ref<Record<string, boolean>>;
  flexOverrides: Ref<Record<string, number>>;
  visibleKeys: ComputedRef<Set<string>>;
  panelColumns: ComputedRef<TablePanelColumn[]>;
  canReset: ComputedRef<boolean>;
  setWidth: (key: string, width: number) => void;
  resetWidth: (key: string) => void;
  setFlexOverride: (key: string, width: number) => void;
  resetFlexOverride: (key: string) => void;
  toggleColumn: (key: string) => void;
  resetVisibility: () => void;
  resetWidths: () => void;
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
  const flexOverrides = ref<Record<string, number>>(initial.flexOverrides);

  function persist(): void {
    if (!persistenceKey) return;
    const sanitized = sanitizeTableState(
      {
        widths: widths.value,
        visibility: visibility.value,
        flexOverrides: flexOverrides.value,
      },
      options.columns(),
    );
    if (
      Object.keys(sanitized.widths).length === 0 &&
      Object.keys(sanitized.visibility).length === 0 &&
      Object.keys(sanitized.flexOverrides).length === 0
    ) {
      clearTableState(storage, persistenceKey);
      return;
    }
    saveTableState(storage, persistenceKey, sanitized);
  }

  watch(
    () =>
      options
        .columns()
        .map((column) => `${String(column.key)}:${isFlexColumn(column) ? 1 : 0}`)
        .join('\u0000'),
    () => {
      let nextWidths: Record<string, number> = widths.value;
      let nextOverrides: Record<string, number> = flexOverrides.value;
      let changed = false;
      for (const column of options.columns()) {
        const key = String(column.key);
        if (isFlexColumn(column)) {
          if (key in nextWidths) {
            if (nextWidths === widths.value) nextWidths = { ...widths.value };
            delete nextWidths[key];
            changed = true;
          }
        } else if (key in nextOverrides) {
          if (nextOverrides === flexOverrides.value) nextOverrides = { ...flexOverrides.value };
          delete nextOverrides[key];
          changed = true;
        }
      }
      if (!changed) return;
      widths.value = nextWidths;
      flexOverrides.value = nextOverrides;
      persist();
    },
  );

  const visibleKeys = computed(() => resolveVisibleKeys(options.columns(), visibility.value));

  const panelColumns = computed<TablePanelColumn[]>(() => {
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

  const canReset = computed(() => Object.keys(visibility.value).length > 0);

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

  function setFlexOverride(key: string, width: number): void {
    flexOverrides.value = { ...flexOverrides.value, [key]: width };
    persist();
  }

  function resetFlexOverride(key: string): void {
    if (!(key in flexOverrides.value)) return;
    const next = { ...flexOverrides.value };
    delete next[key];
    flexOverrides.value = next;
    persist();
  }

  function toggleColumn(key: string): void {
    const next = toggleVisibilityOverrides(options.columns(), visibility.value, key);
    if (next === visibility.value) return;
    visibility.value = { ...next };
    persist();
  }

  function resetVisibility(): void {
    if (Object.keys(visibility.value).length === 0) return;
    visibility.value = {};
    persist();
  }

  function resetWidths(): void {
    if (Object.keys(widths.value).length === 0 && Object.keys(flexOverrides.value).length === 0) {
      return;
    }
    widths.value = {};
    flexOverrides.value = {};
    persist();
  }

  return {
    widths,
    visibility,
    flexOverrides,
    visibleKeys,
    panelColumns,
    canReset,
    setWidth,
    resetWidth,
    setFlexOverride,
    resetFlexOverride,
    toggleColumn,
    resetVisibility,
    resetWidths,
  };
}
