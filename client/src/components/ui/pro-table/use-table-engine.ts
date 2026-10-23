import { computed, onScopeDispose, ref, shallowReactive } from 'vue';
import {
  functionalUpdate,
  useTable,
  type ColumnPinningPosition,
  type ColumnPinningState,
  type ColumnSizingState,
  type ColumnVisibilityState,
  type PaginationState,
  type RowSelectionState,
  type SortingState,
  type Updater,
} from '@tanstack/vue-table';
import { PRO_FEATURES, type ProFeatures } from './features';
import { DEFAULT_PAGE_SIZE } from '@/utils/pagination';
import { toColumnDefs } from './column-defs';
import {
  defaultHiddenList,
  isColumnsAtDefault,
  loadColumnState,
  saveColumnSettings,
  saveColumnWidths,
} from './table-persistence';
import { cssWidth } from './cell';
import type {
  ProColumn,
  ProPagination,
  ProRow,
  ProRowKeyValue,
  ProSelectionKey,
  ProSorterState,
} from './types';

// 表格引擎装配（TanStack v9 useTable + 受控状态桥）：
// - 内部状态片（列宽/显隐/顺序/固定）由 table 自持——v9 的 atom 即 Vue computed/shallowRef，
//   组件内经 computed 读取天然响应式；持久化经 atom 订阅落盘（key 沿用 butler-entry-table-*）
// - 对外 v-model 片（sorter / selected-keys / page / page-size）走 v9 受控模式：
//   state 传 computed（外部值优先于内部 baseAtom），onXxxChange 把 updater 应用回本地 ref 并外抛
// - v-model 未绑定时退回内部 ref 自持（受控可选，非强制）
// - 行模型：display+local 分页挂切片；entry / remote 用 manual 开关关停本地处理
//   （manualPagination 对 entry 也为真——单据不分页）
// - data 恒传浅拷贝 computed：TanStack 行模型按 data 身份 memo，而 entry 是原位 splice 增删行
//   （数组身份不变），拷贝迭代让增删可感；行对象身份保持（编辑域 toRaw 比对不受影响）
// - mode / remote / selectable / pagination 形态是实例级静态选择（构造时定，运行期不切换）；
//   pagination.total / rowKey / columns / data / persistenceKey 经 getter 响应式读取
export function useTableEngine<Row extends ProRow>(options: {
  columns: () => ProColumn[];
  data: () => Row[];
  mode: 'entry' | 'display';
  rowKey: () => string | ((row: Row) => ProRowKeyValue) | undefined;
  remote: boolean;
  selectable: boolean;
  pagination: () => ProPagination | false | undefined;
  persistenceKey: () => string | undefined;
  // v-model 面（未绑定走内部 ref）
  propSorter: () => ProSorterState | null | undefined;
  propSelectedKeys: () => ProSelectionKey[] | undefined;
  propPage: () => number | undefined;
  propPageSize: () => number | undefined;
  onSorter: (v: ProSorterState | null) => void;
  onSelectedKeys: (keys: ProSelectionKey[]) => void;
  onSelectionChange: (keys: ProSelectionKey[], rows: Row[]) => void;
  onPage: (page: number) => void;
  onPageSize: (pageSize: number) => void;
  // 列工程外抛（可观察性，与持久化无关）
  emitWidth: (change: { key: string; width: number | null }) => void;
  emitVisibility: (hiddenKeys: string[]) => void;
  emitOrder: (keys: string[]) => void;
}) {
  const { columns: columnsOf, data: dataOf, mode } = options;
  const rowKeyRef = computed(options.rowKey);
  const pagRef = computed(options.pagination);

  // 分页形态（实例级静态判定）：local = 本地切片；remote / 未启用 = manual（不切片）
  const pagEnabled = mode === 'display' && !!pagRef.value;
  const pagLocal = pagEnabled && (() => (pagRef.value ? pagRef.value.mode === 'local' : false))();
  const defaultPageSize = computed(() => {
    const p = pagRef.value;
    return p ? (p.pageSize ?? DEFAULT_PAGE_SIZE) : DEFAULT_PAGE_SIZE;
  });

  // ---------------- 列定义与初始状态 ----------------

  const columnDefs = computed(() => toColumnDefs<Row>(columnsOf()));

  // 固定列初值（声明式 fixed:'left'|'right' → columnPinning 初态；运行时经面板 pin 改写，
  // 固定状态不持久化——行业惯例（antd/naive 同款），刷新回到声明集）
  const initialPinning = (): ColumnPinningState => ({
    start: columnsOf().filter((c) => c.fixed === 'left').map((c) => c.key),
    end: columnsOf().filter((c) => c.fixed === 'right').map((c) => c.key),
  });

  // 列宽/显隐/顺序初值：挂载时一次性读 localStorage（未配 persistenceKey 得到空集/默认集）
  const loaded = loadColumnState(options.persistenceKey(), columnsOf());

  // ---------------- 受控片：本地 ref + 外部 prop 双源 ----------------

  const innerSorter = ref<ProSorterState | null>(null);
  const innerSelectedKeys = ref<ProSelectionKey[]>([]);
  const innerPage = ref(1);
  const innerPageSize = ref<number | null>(null);

  const sorterValue = computed(() =>
    options.propSorter() !== undefined ? (options.propSorter() as ProSorterState | null) : innerSorter.value,
  );
  const selectedKeysValue = computed(() =>
    options.propSelectedKeys() ?? innerSelectedKeys.value,
  );
  const pageValue = computed(() => options.propPage() ?? innerPage.value);
  const pageSizeValue = computed(
    () => options.propPageSize() ?? innerPageSize.value ?? defaultPageSize.value,
  );

  // 排序状态（单列）：{key, order} ↔ SortingState[{id, desc}]
  const sortingState = computed<SortingState>(() => {
    const s = sorterValue.value;
    return s?.order ? [{ id: s.key, desc: s.order === 'desc' }] : [];
  });

  // 选择状态：selectedKeys → Record<rowId, true>。id 形态记档——rowKey 为数字字段时外抛还原
  // 成数字（消费方状态是 number[]），跨页保留的 id 经记档还原原始形态
  const keyForms = new Map<string, ProSelectionKey>();
  const rowSelectionState = computed<RowSelectionState>(() => {
    keyForms.clear();
    const o: RowSelectionState = {};
    for (const k of selectedKeysValue.value) {
      const id = String(k);
      keyForms.set(id, k);
      o[id] = true;
    }
    return o;
  });

  const paginationState = computed<PaginationState>(() => ({
    pageIndex: Math.max(0, pageValue.value - 1),
    pageSize: pageSizeValue.value,
  }));

  // 受控 state（外部值优先于 baseAtom；adapter 经 watch 同步进 options）
  const stateRef = computed(() => ({
    sorting: sortingState.value,
    rowSelection: rowSelectionState.value,
    pagination: paginationState.value,
  }));

  function onSortingChange(u: Updater<SortingState>) {
    const next = functionalUpdate(u, table.store.get().sorting);
    const first = next[0];
    const val: ProSorterState | null = first
      ? { key: first.id, order: first.desc ? 'desc' : 'asc' }
      : null;
    innerSorter.value = val;
    options.onSorter(val);
  }

  function resolveKeyForm(id: string): ProSelectionKey {
    // 记档里能找到原始形态最好；找不到（跨页已选）用当前数据回查，再不行数字还原
    const cached = keyForms.get(id);
    if (cached !== undefined) return cached;
    const row = table.getRow(id, true);
    if (row) return resolveRowKey(row.original, row.index);
    return /^-?\d+(\.\d+)?$/.test(id) ? Number(id) : id;
  }

  function onRowSelectionChange(u: Updater<RowSelectionState>) {
    // 受控往返的并发防线：v-model 的 state 经 adapter 的 pre-flush watch 回灌 atom，同一
    // tick 内连点两个 checkbox 时第二次 toggle 仍基于滞后的 store 态——直接采纳 next 会
    // 覆盖前一次选择。改为从 next 提取"新增/移除意图"，相对自家最新 keys 合并
    const storeTrue = new Set(
      Object.keys(table.store.get().rowSelection).filter((k) => table.store.get().rowSelection[k]),
    );
    const next = functionalUpdate(u, table.store.get().rowSelection);
    const nextTrue = new Set(Object.keys(next).filter((k) => next[k]));
    const added = [...nextTrue].filter((id) => !storeTrue.has(id));
    const removed = [...storeTrue].filter((id) => !nextTrue.has(id));
    const removedSet = new Set(removed);
    const mergedIds = new Set(
      [...selectedKeysValue.value.map(String)].filter((id) => !removedSet.has(id)),
    );
    for (const id of added) mergedIds.add(id);
    // 回填当前数据的 key 形态记档（面板全选/行勾选路径覆盖本页所有行）
    for (const r of table.getRowModel().rows) {
      keyForms.set(String(r.id), resolveRowKey(r.original, r.index));
    }
    const ids = [...mergedIds];
    const keys = ids.map(resolveKeyForm);
    innerSelectedKeys.value = keys;
    options.onSelectedKeys(keys);
    const rows = ids
      .map((id) => table.getRow(id, true)?.original)
      .filter((r): r is Row => !!r);
    options.onSelectionChange(keys, rows);
  }

  function onPaginationChange(u: Updater<PaginationState>) {
    const next = functionalUpdate(u, table.store.get().pagination);
    const next1Based = next.pageIndex + 1;
    if (next.pageSize !== pageSizeValue.value) {
      innerPageSize.value = next.pageSize;
      options.onPageSize(next.pageSize);
      // 每页条数变化回到第 1 页（antd 惯例，避免落进不存在的页码）
      if (next1Based !== 1) {
        innerPage.value = 1;
        options.onPage(1);
        return;
      }
    }
    if (next1Based !== pageValue.value) {
      innerPage.value = next1Based;
      options.onPage(next1Based);
    }
  }

  // ---------------- 行 id ----------------

  function resolveRowKey(row: Row, index: number): ProRowKeyValue {
    const key = rowKeyRef.value;
    if (typeof key === 'function') return key(row);
    if (key != null) {
      const v = row[key];
      return v == null || v === '' ? index : (v as ProRowKeyValue);
    }
    return index;
  }

  const getRowId =
    options.rowKey !== undefined
      ? (row: Row, index: number) => String(resolveRowKey(row, index))
      : undefined;

  // ---------------- 装配 ----------------

  const tableData = computed(() => dataOf().slice());

  const remoteTotal = computed(() => {
    const p = pagRef.value;
    return p && p.mode === 'remote' ? p.total : undefined;
  });

  const table = useTable<ProFeatures, Row>({
    features: PRO_FEATURES,
    data: tableData,
    columns: columnDefs,
    ...(getRowId ? { getRowId } : {}),
    enableSorting: mode === 'display',
    manualSorting: options.remote,
    enableRowSelection: options.selectable,
    manualPagination: !pagLocal,
    autoResetAll: false,
    ...(remoteTotal.value != null ? { rowCount: remoteTotal } : {}),
    initialState: {
      columnSizing: loaded.columnSizing,
      columnVisibility: loaded.columnVisibility,
      columnOrder: loaded.columnOrder,
      columnPinning: initialPinning(),
    },
    state: stateRef,
    onSortingChange,
    onRowSelectionChange,
    onPaginationChange,
  });

  // ---------------- 列派生（渲染与面板的单一来源）----------------

  // 生效顺序（order 状态过滤已删列，未排序新列按定义顺序追加）——与旧 orderedColumns 同构
  const orderedAllColumns = computed<ProColumn[]>(() => {
    const defs = columnsOf();
    const order = table.store.get().columnOrder;
    if (!order.length) return defs;
    const byKey = new Map(defs.map((c) => [c.key, c] as const));
    const ordered = order.map((k) => byKey.get(k)).filter((c): c is ProColumn => !!c);
    const inOrder = new Set(order);
    return [...ordered, ...defs.filter((c) => !inOrder.has(c.key))];
  });

  const hiddenKeys = computed<ReadonlySet<string>>(() => {
    const vis = table.store.get().columnVisibility;
    return new Set(Object.keys(vis).filter((k) => vis[k] === false));
  });

  // 可见列（生效顺序，无固定分区）——entry 跳格链 / 面板勾选的列源
  const visibleColumns = computed<ProColumn[]>(() =>
    orderedAllColumns.value.filter((c) => !hiddenKeys.value.has(c.key)),
  );

  // 渲染顺序（display）：start 固定 → 中间 → end 固定。手动拼装（同构 TanStack
  // row.getVisibleCells 的分区序）避免逐行构建 Cell 对象——渲染直读 row[key]
  const displayColumns = computed<ProColumn[]>(() => {
    const pinning = table.store.get().columnPinning;
    const byKey = new Map(orderedAllColumns.value.map((c) => [c.key, c] as const));
    const take = (keys: string[]) =>
      keys
        .map((k) => byKey.get(k))
        .filter((c): c is ProColumn => !!c && !hiddenKeys.value.has(c.key));
    const pinnedIn = new Set([...pinning.start, ...pinning.end]);
    const center = visibleColumns.value.filter((c) => !pinnedIn.has(c.key));
    return [...take(pinning.start), ...center, ...take(pinning.end)];
  });

  // 固定位置查询（皮肤 sticky 定位与面板固定态共用）
  function pinOf(key: string): ColumnPinningPosition {
    const p = table.store.get().columnPinning;
    if (p.start.includes(key)) return 'start';
    if (p.end.includes(key)) return 'end';
    return false;
  }

  // 面板列清单——三分区稳定序（2026-10-09 定稿：显隐不改变面板行位置）：start/end 桶按
  // pinning 数组序（= 渲染序），center 桶按 columnOrder 生效序——隐藏列插回原位（旧构造
  // "可见列渲染序 + 隐藏列全局追尾"随勾选漂移，重新勾选又跳回，用户否决）。隐藏的固定列
  // 也在其固定分区原位（重新勾选即回渲染）
  const panelColumns = computed<Array<{ col: ProColumn; pinned: ColumnPinningPosition }>>(() => {
    const pinning = table.store.get().columnPinning;
    const byKey = new Map(orderedAllColumns.value.map((c) => [c.key, c] as const));
    const pinnedIn = new Set([...pinning.start, ...pinning.end]);
    const withPin = (keys: string[], pinned: ColumnPinningPosition) =>
      keys
        .map((k) => byKey.get(k))
        .filter((c): c is ProColumn => !!c)
        .map((col) => ({ col, pinned }));
    return [
      ...withPin(pinning.start, 'start'),
      ...orderedAllColumns.value
        .filter((c) => !pinnedIn.has(c.key))
        .map((col) => ({ col, pinned: false as const })),
      ...withPin(pinning.end, 'end'),
    ];
  });

  // ---------------- 列工程动作（面板/拖拽宽度提交的落点）----------------

  // 勾选/取消勾选（即时生效）。「取消勾选会藏掉最后一个可藏列」拒绝——防绕过视图层把表格藏空
  function toggleColumn(key: string) {
    const cols = orderedAllColumns.value;
    const col = cols.find((c) => c.key === key);
    if (!col || col.hideable === false) return;
    const vis = table.store.get().columnVisibility;
    const hiding = vis[key] !== false;
    if (hiding) {
      const hideable = cols.filter((c) => c.hideable !== false);
      const visibleAfter = hideable.filter((c) => c.key === key || vis[c.key] !== false);
      if (visibleAfter.length <= 1) return;
    }
    table.setColumnVisibility((prev) => ({ ...prev, [key]: prev[key] === false }));
  }

  function setOrder(keys: readonly string[]) {
    const known = new Set(columnsOf().map((c) => c.key));
    table.setColumnOrder(keys.filter((k) => known.has(k)));
  }

  // 面板固定/取消固定（运行时 columnPinning 状态，不持久化）
  function togglePin(key: string, pos: 'start' | 'end' | null) {
    table.setColumnPinning((prev) => ({
      start:
        pos === 'start' ? [...new Set([...prev.start, key])] : prev.start.filter((k) => k !== key),
      end: pos === 'end' ? [...new Set([...prev.end, key])] : prev.end.filter((k) => k !== key),
    }));
  }

  // 面板三分区拖拽的全量提交（AG Grid Columns Tool Panel 范式）：order 与 pinning 必须一次
  // 应用——固定列渲染序由 pinning 数组决定（displayColumns 的 take(pinning.start)），拆两个
  // 写入会有半状态窗口（顺序已变、固定未变的瞬时渲染）。去重 + 未知 key 过滤作输入防线
  function applyPanelLayout(zones: {
    start: readonly string[];
    center: readonly string[];
    end: readonly string[];
  }) {
    const known = new Set(columnsOf().map((c) => c.key));
    const clean = (keys: readonly string[]) => [...new Set(keys.filter((k) => known.has(k)))];
    const start = clean(zones.start);
    const end = clean(zones.end);
    table.setColumnOrder([...start, ...clean(zones.center), ...end]);
    table.setColumnPinning(() => ({ start, end }));
  }

  // 批量显隐（面板全选/尽藏）：整组替换 columnVisibility（隐藏集全量，含 defaultHidden 列的
  // 解除）。至少一列可见防线与 toggleColumn 同口径——全藏请求保住当前首个可见列
  function setHiddenColumns(keys: readonly string[]) {
    const cols = orderedAllColumns.value;
    const hideable = new Set(cols.filter((c) => c.hideable !== false).map((c) => c.key));
    const next = new Set(keys.filter((k) => hideable.has(k)));
    if (cols.every((c) => next.has(c.key))) {
      const keep = visibleColumns.value[0]?.key ?? cols.find((c) => c.hideable !== false)?.key;
      if (keep) next.delete(keep);
    }
    table.setColumnVisibility(() => {
      const o: ColumnVisibilityState = {};
      for (const k of next) o[k] = false;
      return o;
    });
  }

  // 默认态判定含固定列（声明式 fixed 集）与列宽覆盖值——面板重置按钮的亮灭覆盖全维度
  function isPinningAtDefault(): boolean {
    const init = initialPinning();
    const cur = table.store.get().columnPinning;
    return cur.start.join('\u0000') === init.start.join('\u0000') &&
      cur.end.join('\u0000') === init.end.join('\u0000');
  }

  const isAtDefault = computed(
    () =>
      isColumnsAtDefault(
        table.store.get().columnOrder,
        table.store.get().columnVisibility,
        columnsOf(),
      ) &&
      isPinningAtDefault() &&
      Object.keys(table.store.get().columnSizing).length === 0,
  );

  // 重置 = 恢复出厂默认（显隐 defaultHidden + 定义顺序 + 声明式固定 + 定义列宽 + 清旧基线）；
  // 出厂态 = 首启基线量宽而非纯定义宽——基线由皮肤层在重置后立即重建（ProTable
  // onPanelReset），此处只清旧基线防隐藏/已删列残留
  function resetColumns() {
    if (isAtDefault.value) return;
    table.setColumnVisibility(() => {
      const o: ColumnVisibilityState = {};
      for (const k of defaultHiddenList(columnsOf())) o[k] = false;
      return o;
    });
    table.setColumnOrder([]);
    table.setColumnPinning(initialPinning());
    table.setColumnSizing({});
    baselineWidths.clear();
  }

  // 列宽：TanStack columnSizing 为静止源（初值 = 持久化覆盖值）；拖拽/双击经 use-column-resize
  // 提交进来。渲染宽度 = 覆盖值 > 首启基线 > 列定义（数字 px/字符串原样/undefined 弹性）。
  // 首启基线（2026-10-09）：display 首次数据到手后按内容算的内存层默认宽——不落盘（不污染
  // 用户定制判定，刷新后随数据形态重算），仅对从未定制过的列生效（用户意愿绝对优先）
  const baselineWidths = shallowReactive(new Map<string, number>());

  function widthOf(col: ProColumn): string | undefined {
    const override = table.store.get().columnSizing[col.key];
    if (override != null) return `${override}px`;
    const base = baselineWidths.get(col.key);
    if (base != null) return `${base}px`;
    return cssWidth(col.width);
  }

  // 基线写入（浅合并）：有宽度覆盖值的列跳过——用户意愿绝对优先（渲染链上覆盖值本来
  // 也压过基线，此处过滤保持基线集纯净，重置清基线后语义一致）
  function setBaselineWidths(entries: Record<string, number>) {
    const sizing = table.store.get().columnSizing;
    for (const [k, v] of Object.entries(entries)) {
      if (sizing[k] != null) continue;
      baselineWidths.set(k, v);
    }
  }
  function commitWidths(entries: Record<string, number>) {
    table.setColumnSizing((prev) => ({ ...prev, ...entries }));
    for (const [key, width] of Object.entries(entries)) {
      options.emitWidth({ key, width });
    }
  }
  function resetWidth(key: string) {
    table.setColumnSizing((prev) => {
      const next: ColumnSizingState = { ...prev };
      delete next[key];
      return next;
    });
    options.emitWidth({ key, width: null });
  }

  // ---------------- 持久化订阅（atom 变化即落盘 + 外抛）----------------

  // 订阅 v9 状态 atom（vue 适配层的 subscribe = 同步 watch），落盘防抖 200ms 批量写
  let colsSaveTimer = 0;
  let widthsSaveTimer = 0;
  function scheduleColsSave() {
    if (!options.persistenceKey()) return;
    clearTimeout(colsSaveTimer);
    colsSaveTimer = window.setTimeout(() => {
      const s = table.store.get();
      saveColumnSettings(options.persistenceKey()!, s.columnOrder, s.columnVisibility, columnsOf());
    }, 200);
  }
  function scheduleWidthsSave() {
    if (!options.persistenceKey()) return;
    clearTimeout(widthsSaveTimer);
    widthsSaveTimer = window.setTimeout(() => {
      saveColumnWidths(options.persistenceKey()!, table.store.get().columnSizing, columnsOf());
    }, 200);
  }

  const disposeFns: Array<() => void> = [
    () => clearTimeout(colsSaveTimer),
    () => clearTimeout(widthsSaveTimer),
  ];
  const sub1 = table.atoms.columnVisibility?.subscribe(() => {
    scheduleColsSave();
    options.emitVisibility([...hiddenKeys.value]);
  });
  const sub2 = table.atoms.columnOrder?.subscribe(() => {
    scheduleColsSave();
    options.emitOrder(orderedAllColumns.value.map((c) => c.key));
  });
  const sub3 = table.atoms.columnSizing?.subscribe(scheduleWidthsSave);
  for (const s of [sub1, sub2, sub3]) if (s) disposeFns.push(() => s.unsubscribe());
  onScopeDispose(() => disposeFns.forEach((fn) => fn()));

  // ---------------- 行模型与便捷读 ----------------

  const rowModel = computed(() => table.getRowModel());

  return {
    table,
    rowModel,
    orderedAllColumns,
    visibleColumns,
    displayColumns,
    hiddenKeys,
    panelColumns,
    isAtDefault,
    toggleColumn,
    setOrder,
    resetColumns,
    togglePin,
    applyPanelLayout,
    setHiddenColumns,
    setBaselineWidths,
    pinOf,
    widthOf,
    commitWidths,
    resetWidth,
    clearSorting: () => table.setSorting([]),
    // 选择便捷读（皮肤表头三态 checkbox 用）
    isAllPageRowsSelected: () => table.getIsAllPageRowsSelected(),
    isSomePageRowsSelected: () => table.getIsSomePageRowsSelected(),
    toggleAllPageRowsSelected: (value?: boolean) => table.toggleAllPageRowsSelected(value),
    // 分页便捷读（NPagination 接线）
    rowCount: () => table.getRowCount(),
    pagEnabled,
    pagLocal,
    pageValue,
    pageSizeValue,
    setPageIndex0: (zeroBased: number) => table.setPageIndex(zeroBased),
    setPageSize: (ps: number) => table.setPageSize(ps),
  };
}
