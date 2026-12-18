import { computed, ref, type ComputedRef, type Ref } from 'vue';
import { watchDebounced } from '@vueuse/core';
import { clearTableLayout, loadTableLayout, resolveStorage, saveTableLayout } from './persistence';
import {
  effectiveOrder,
  effectiveVisibleKeys,
  partitionKeys,
  renderSequence,
  type VisibilitySpec,
  type WidthSpec,
} from './derive-columns';
import type { TablePanelLayout, TablePinState } from './types';

export function useControlledModel<T>(prop: () => T | undefined, emit: (value: T) => void, initial: T): Ref<T> {
  const inner = ref(initial) as Ref<T>;
  return computed({
    get: () => {
      const external = prop();
      return external !== undefined ? external : inner.value;
    },
    set: (value) => {
      inner.value = value;
      emit(value);
    },
  });
}

export interface ColumnLayoutSpec extends VisibilitySpec, WidthSpec {
  key: string;
}

export interface ColumnLayoutState {
  orderedKeys: ComputedRef<string[]>;
  visibleKeys: ComputedRef<Set<string>>;
  renderKeys: ComputedRef<string[]>;
  panelLayout: ComputedRef<TablePanelLayout>;
  widths: Ref<Record<string, number>>;
  visibility: Ref<Record<string, boolean>>;
  pinning: Ref<TablePinState>;
  isAtDefault: ComputedRef<boolean>;
  setWidth(key: string, width: number | null): void;
  setPin(key: string, pin: 'left' | 'right' | null): void;
  commitPanelLayout(layout: TablePanelLayout): void;
  setHiddenKeys(keys: readonly string[]): void;
  reset(): void;
}

export function createColumnLayoutState<Column extends ColumnLayoutSpec>(options: {
  columns: () => readonly Column[];
  persistenceKey?: string;
  storage?: Storage;
}): ColumnLayoutState {
  const columnsOf = options.columns;
  const persistenceKey = options.persistenceKey;
  const storage = options.storage ?? resolveStorage();
  const saved = persistenceKey ? loadTableLayout(storage, persistenceKey) : null;

  const order = ref<string[]>(saved?.order ?? []);
  const visibility = ref<Record<string, boolean>>(saved?.visibility ?? {});
  const widths = ref<Record<string, number>>(saved?.widths ?? {});
  const pinning = ref<TablePinState>({ left: [], right: [] });

  const declaredKeys = computed(() => columnsOf().map((column) => column.key as string));
  const orderedKeys = computed(() => effectiveOrder(declaredKeys.value, order.value));
  const visibleKeys = computed(() => effectiveVisibleKeys(columnsOf(), visibility.value));
  const panelLayout = computed(() => partitionKeys(orderedKeys.value, pinning.value));
  const renderKeys = computed(() => renderSequence(panelLayout.value));
  const isAtDefault = computed(
    () =>
      Object.keys(widths.value).length === 0 &&
      Object.keys(visibility.value).length === 0 &&
      order.value.length === 0,
  );

  function setWidth(key: string, width: number | null): void {
    const next = { ...widths.value };
    if (width == null) delete next[key];
    else next[key] = width;
    widths.value = next;
  }

  function setPin(key: string, pin: 'left' | 'right' | null): void {
    const next: TablePinState = {
      left: pinning.value.left.filter((candidate) => candidate !== key),
      right: pinning.value.right.filter((candidate) => candidate !== key),
    };
    if (pin === 'left') next.left = [...next.left, key];
    if (pin === 'right') next.right = [...next.right, key];
    pinning.value = next;
  }

  function commitPanelLayout(layout: TablePanelLayout): void {
    order.value = [...layout.left, ...layout.center, ...layout.right];
    pinning.value = { left: [...layout.left], right: [...layout.right] };
  }

  function setHiddenKeys(keys: readonly string[]): void {
    const hidden = new Set(keys);
    const next: Record<string, boolean> = {};
    for (const column of columnsOf()) {
      if (column.hideable === false) continue;
      next[column.key as string] = !hidden.has(column.key as string);
    }
    ensureSomeVisible(next);
    visibility.value = next;
  }

  function ensureSomeVisible(record: Record<string, boolean>): void {
    if (effectiveVisibleKeys(columnsOf(), record).size > 0) return;
    for (const key of orderedKeys.value) {
      const column = columnsOf().find((candidate) => (candidate.key as string) === key);
      if (column && column.hideable !== false) {
        record[key] = true;
        return;
      }
    }
  }

  function reset(): void {
    order.value = [];
    visibility.value = {};
    widths.value = {};
    pinning.value = { left: [], right: [] };
    if (persistenceKey) clearTableLayout(storage, persistenceKey);
  }

  if (persistenceKey) {
    watchDebounced(
      [widths, order, visibility],
      () => {
        const declaredSet = new Set(declaredKeys.value);
        const cleanWidths: Record<string, number> = {};
        for (const [key, width] of Object.entries(widths.value)) {
          if (declaredSet.has(key)) cleanWidths[key] = width;
        }
        const cleanVisibility: Record<string, boolean> = {};
        for (const [key, shown] of Object.entries(visibility.value)) {
          const column = columnsOf().find((candidate) => (candidate.key as string) === key);
          if (column && column.hideable !== false) cleanVisibility[key] = shown;
        }
        saveTableLayout(storage, persistenceKey, {
          v: 1,
          widths: cleanWidths,
          order: order.value,
          visibility: cleanVisibility,
        });
      },
      { debounce: 200, maxWait: 1000 },
    );
  }

  return {
    orderedKeys,
    visibleKeys,
    renderKeys,
    panelLayout,
    widths,
    visibility,
    pinning,
    isAtDefault,
    setWidth,
    setPin,
    commitPanelLayout,
    setHiddenKeys,
    reset,
  };
}
