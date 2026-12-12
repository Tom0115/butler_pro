import { computed } from 'vue';
import type { ComputedRef } from 'vue';
import type { ProColumn } from './types';

/**
 * display 形态的排序 / 全选 / 翻页 / 双击落点：全部薄接线到引擎，无自有状态。
 * entry 下调用方不渲染这些入口（排序点击与分页条都按 isEntry 关）。
 */
export function useDisplayControls(options: {
  isEntry: boolean;
  engine: {
    isAllPageRowsSelected: () => boolean;
    isSomePageRowsSelected: () => boolean;
    toggleAllPageRowsSelected: (v: boolean) => void;
    setPageIndex0: (i: number) => void;
    setPageSize: (ps: number) => void;
    pinOf: (key: string) => 'start' | 'end' | false;
  };
  table: {
    getColumn: (key: string) =>
      | { getIsSorted: () => 'asc' | 'desc' | false; toggleSorting: () => void }
      | undefined;
  };
  columns: ComputedRef<ProColumn[]>;
  showSelCol: boolean;
  showIdxCol: boolean;
}) {
  const { engine, table, columns } = options;

  function sortDirOf(col: ProColumn): 'asc' | 'desc' | false {
    return table.getColumn(col.key)?.getIsSorted() ?? false;
  }

  function toggleSort(col: ProColumn) {
    if (!options.isEntry && col.sorter) table.getColumn(col.key)?.toggleSorting();
  }

  const selectAllChecked = computed(() => engine.isAllPageRowsSelected());
  const selectAllIndeterminate = computed(
    () => !selectAllChecked.value && engine.isSomePageRowsSelected(),
  );

  function onSelectAllChange() {
    engine.toggleAllPageRowsSelected(!selectAllChecked.value);
  }

  function onPageUpdate(p: number) {
    engine.setPageIndex0(p - 1);
  }
  function onPageSizeUpdate(ps: number) {
    engine.setPageSize(ps);
  }

  // 行双击落点列 key（消费方豁免特定列——如行内编辑列双击不进详情）
  function rowDblclickKey(e: MouseEvent): string | undefined {
    const td = (e.target as HTMLElement).closest('td');
    if (!td || td.classList.contains('pt-filler')) return undefined;
    const leadCount = (options.showSelCol ? 1 : 0) + (options.showIdxCol ? 1 : 0);
    let idx = td.cellIndex - leadCount;
    // 填充格常驻行内（滚动区尾/右固定区前）：右固定列的 cellIndex 比 data 列序多 1，扣回
    const centerCount = columns.value.filter((c) => engine.pinOf(c.key) !== 'end').length;
    if (idx >= centerCount) idx -= 1;
    return columns.value[idx]?.key;
  }

  return {
    sortDirOf,
    toggleSort,
    selectAllChecked,
    selectAllIndeterminate,
    onSelectAllChange,
    onPageUpdate,
    onPageSizeUpdate,
    rowDblclickKey,
  };
}
