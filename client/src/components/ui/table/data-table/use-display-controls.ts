import { computed, watch } from 'vue';
import { useControlledModel } from '../core/state';
import { nextSorterState, sortRows } from '../core/sort';
import { mergeKeys, pageSelectionPhase, pruneSelection, removeKeys, rowKeyOf, rowKeysOf, toggleKey } from '../core/selection';
import { clampPage, pageCountOf, slicePage } from '../core/derive-rows';
import type { DisplayColumn } from '../core/column';
import type { TableSorterState } from '../core/types';

export interface DataTablePagination {
  mode: 'local' | 'remote';
  total?: number;
  pageSize?: number;
}

export function useDisplayControls<Row extends object>(options: {
  data: () => Row[];
  columns: () => DisplayColumn<Row>[];
  rowKey: () => string | ((row: Row, index: number) => string) | undefined;
  remote: () => boolean;
  pagination: () => DataTablePagination | false | undefined;
  sorter: () => TableSorterState | null | undefined;
  selectedKeys: () => string[] | undefined;
  page: () => number | undefined;
  pageSize: () => number | undefined;
  emitSorter: (v: TableSorterState | null) => void;
  emitSelectedKeys: (keys: string[]) => void;
  emitSelectionChange: (keys: string[], rows: Row[]) => void;
  emitPage: (page: number) => void;
  emitPageSize: (pageSize: number) => void;
  defaultPageSize: number;
  localPageSizeOf: () => number | undefined;
}) {
  const sorterModel = useControlledModel<TableSorterState | null>(options.sorter, options.emitSorter, null);
  const selectionModel = useControlledModel<string[]>(options.selectedKeys, options.emitSelectedKeys, []);
  const pageModel = useControlledModel<number>(options.page, options.emitPage, 1);
  const pageSizeModel = useControlledModel<number>(
    options.pageSize,
    (size) => {
      pageModel.value = 1;
      options.emitPageSize(size);
    },
    options.defaultPageSize,
  );

  const pag = computed(() => options.pagination() || null);
  const pagEnabled = computed(() => pag.value != null);

  function effectivePageSize(): number {
    const declared = pag.value?.pageSize ?? options.localPageSizeOf();
    return declared ?? pageSizeModel.value;
  }

  const sortedRows = computed(() =>
    options.remote() ? options.data() : sortRows(options.data(), sorterModel.value, options.columns()),
  );

  const viewRows = computed(() => {
    const config = pag.value;
    if (!config || config.mode !== 'local') return sortedRows.value;
    return slicePage(sortedRows.value, pageModel.value, effectivePageSize());
  });

  const rowCount = computed(() => {
    const config = pag.value;
    if (config?.mode === 'remote') return config.total ?? 0;
    if (config?.mode === 'local') return sortedRows.value.length;
    return sortedRows.value.length;
  });

  const presentKeySet = computed(() => new Set(rowKeysOf(options.data(), options.rowKey())));

  watch(presentKeySet, (present) => {
    if (options.remote()) return;
    const pruned = pruneSelection(selectionModel.value, present);
    if (pruned.length !== selectionModel.value.length) selectionModel.value = pruned;
  });

  watch(
    () => pag.value?.mode === 'remote' ? pag.value.total ?? 0 : null,
    (total) => {
      if (total == null) return;
      const maxPage = pageCountOf(total, effectivePageSize());
      if (pageModel.value > maxPage) pageModel.value = maxPage;
    },
  );

  function keyOf(row: Row, index: number): string {
    return rowKeyOf(row, options.rowKey(), index);
  }

  const viewKeySet = computed(() => new Set(viewRows.value.map((row, index) => keyOf(row, index))));

  const selectedSet = computed(() => new Set(selectionModel.value));

  const selectAllChecked = computed(() => pageSelectionPhase([...viewKeySet.value], selectedSet.value) === 'all');

  const selectAllIndeterminate = computed(
    () => !selectAllChecked.value && pageSelectionPhase([...viewKeySet.value], selectedSet.value) === 'some',
  );

  function commitSelection(next: string[]): void {
    selectionModel.value = next;
    const set = new Set(next);
    const rows = options.data().filter((row, index) => set.has(keyOf(row, index)));
    options.emitSelectionChange(next, rows);
  }

  function onSelectAllChange(): void {
    const pageKeys = [...viewKeySet.value];
    if (pageSelectionPhase(pageKeys, selectedSet.value) === 'all') {
      commitSelection(removeKeys(selectionModel.value, pageKeys));
      return;
    }
    commitSelection(mergeKeys(selectionModel.value, pageKeys));
  }

  function onRowToggle(row: Row, index: number): void {
    commitSelection(toggleKey(selectionModel.value, keyOf(row, index)));
  }

  function toggleSort(col: DisplayColumn<Row>): void {
    if (!col.sorter) return;
    sorterModel.value = nextSorterState(sorterModel.value, col.key);
  }

  function sortDirOf(col: DisplayColumn<Row>): 'asc' | 'desc' | false {
    const current = sorterModel.value;
    if (!current || current.key !== col.key || current.order == null) return false;
    return current.order;
  }

  function clearSorter(): void {
    sorterModel.value = null;
  }

  function clampPageTo(total: number): void {
    pageModel.value = clampPage(pageModel.value, total, effectivePageSize());
  }

  return {
    sorterModel,
    selectionModel,
    pageModel,
    pageSizeModel,
    pagEnabled,
    pag,
    sortedRows,
    viewRows,
    rowCount,
    keyOf,
    selectedSet,
    selectAllChecked,
    selectAllIndeterminate,
    onSelectAllChange,
    onRowToggle,
    toggleSort,
    sortDirOf,
    clearSorter,
    clampPageTo,
  };
}
