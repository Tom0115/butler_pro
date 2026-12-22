<script setup lang="ts" generic="Row extends object">
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch, type CSSProperties } from 'vue';
import { useEventListener, useResizeObserver } from '@vueuse/core';
import { NCheckbox, NEmpty, NSpin } from 'naive-ui';
import TableScrollbars from '../shared/TableScrollbars.vue';
import ColumnSettings from '../shared/ColumnSettings.vue';
import { resolveScrollEdges, SCROLL_OVERFLOW_EPSILON } from '../shared/scrollbar';
import {
  INDEX_COLUMN_WIDTH,
  SELECTION_COLUMN_WIDTH,
  flexDeclarationIssue,
  isFlexColumn,
  resolveGridBorders,
  resolveTableLayout,
} from './columns';
import { activeCellStillVisible, isSameActiveCell } from './active-cell';
import {
  pageSelectionPhase,
  togglePageSelection,
  toggleRowSelection,
} from './selection';
import { tableThemeVars } from './theme';
import { DEFAULT_CELL_PADDING_X, DEFAULT_ROW_HEIGHT, resolveTableMetrics } from './metrics';
import { snappedLineWidth } from './resize';
import { useColumnResize } from './use-column-resize';
import { useTableColumns } from './use-columns';
import type { DataTableInstance } from './instance';
import type {
  DataTableColumn,
  DataTableRowKey,
  DataTableVisibleColumn,
  TableActiveCell,
  TableColumnAlign,
  TableLayoutItem,
} from './types';

defineOptions({ name: 'DataTable' });

const props = withDefaults(
  defineProps<{
    data: readonly Row[];
    columns: readonly DataTableColumn<Row>[];
    rowKey: DataTableRowKey<Row>;
    caption?: string;
    loading?: boolean;
    empty?: string;
    height?: 'fill' | 'auto';
    selectable?: boolean;
    selectedKeys?: readonly string[];
    activeRowKey?: string | null;
    rowClass?: (row: Row) => string | undefined;
    showIndex?: boolean;
    startIndex?: number;
    cellHighlight?: boolean;
    gridLines?: boolean;
    bordered?: boolean;
    columnSettings?: boolean;
    persistenceKey?: string;
    rowHeight?: number;
    headerHeight?: number;
    cellPaddingX?: number;
    scrollbarMode?: 'overlay' | 'strip';
    scrollbarSize?: number;
    scrollbarGutter?: number;
    scrollbarRadius?: number;
  }>(),
  {
    caption: '数据列表',
    loading: false,
    empty: '暂无数据',
    height: 'fill',
    selectable: false,
    selectedKeys: () => [],
    activeRowKey: undefined,
    rowClass: undefined,
    showIndex: false,
    startIndex: 1,
    cellHighlight: false,
    gridLines: false,
    bordered: false,
    columnSettings: true,
    persistenceKey: undefined,
    rowHeight: DEFAULT_ROW_HEIGHT,
    headerHeight: undefined,
    cellPaddingX: DEFAULT_CELL_PADDING_X,
    scrollbarMode: 'overlay',
    scrollbarSize: -1,
    scrollbarGutter: -1,
    scrollbarRadius: -1,
  },
);

const emit = defineEmits<{
  'update:selectedKeys': [keys: string[]];
  rowClick: [row: Row, index: number];
  rowHover: [row: Row, index: number];
  rowDblclick: [row: Row, index: number, key: string | undefined];
  cellClick: [row: Row, index: number, columnKey: string];
  horizontalOverflowChange: [overflow: boolean];
}>();

defineSlots<{
  empty: () => unknown;
  [name: string]: (slotProps: { row: Row; index: number }) => unknown;
}>();

const wrapEl = ref<HTMLDivElement | null>(null);
const tableEl = ref<HTMLTableElement | null>(null);
const scrollbarsRef = ref<InstanceType<typeof TableScrollbars> | null>(null);
const vScrollbarsRef = ref<InstanceType<typeof TableScrollbars> | null>(null);
const hScrollbarsRef = ref<InstanceType<typeof TableScrollbars> | null>(null);
const availableWidth = ref<number | null>(null);
const activeCell = ref<TableActiveCell | null>(null);

const scrolledX = ref(false);
const atEndX = ref(true);

const columnsState = useTableColumns<Row>({
  columns: () => props.columns,
  persistenceKey: props.persistenceKey,
});

function columnOfKey(key: string): DataTableColumn<Row> | undefined {
  return props.columns.find((column) => String(column.key) === key);
}

const resize = useColumnResize<Row>({
  onCommit: (key, width) => {
    const column = columnOfKey(key);
    if (column && isFlexColumn(column)) columnsState.setFlexOverride(key, width);
    else columnsState.setWidth(key, width);
  },
  onReset: (key) => {
    const column = columnOfKey(key);
    if (column && isFlexColumn(column)) columnsState.resetFlexOverride(key);
    else columnsState.resetWidth(key);
  },
});

const reportedFlexIssues = new Set<string>();

watch(
  () => props.columns,
  (columns) => {
    if (!import.meta.env.DEV) return;
    for (const column of columns) {
      const issue = flexDeclarationIssue(column);
      if (!issue) continue;
      const key = String(column.key);
      const signature = `${key}:${issue}`;
      if (reportedFlexIssues.has(signature)) continue;
      reportedFlexIssues.add(signature);
      if (issue === 'invalid') {
        console.error(
          `[table] 列 "${key}" 的 flex 必须为大于 0 的有限数字，已按普通列处理`,
        );
      } else if (issue === 'width-conflict') {
        console.error(
          `[table] 列 "${key}" 同时声明 flex 与 width，已按 width 固定列处理并忽略 flex`,
        );
      } else {
        console.error(
          `[table] 列 "${key}" 同时声明 flex 与 fixed，已按固定列处理并忽略 flex`,
        );
      }
    }
  },
  { immediate: true },
);

const showSelCol = computed(() => props.selectable === true);
const highlightEnabled = computed(() => props.cellHighlight === true);

const showIdxCol = computed(
  () => props.showIndex === true || (props.columnSettings === true && props.columns.length > 0),
);
const showPanel = computed(
  () => props.columnSettings === true && props.columns.length > 0,
);

const layout = computed(() =>
  resolveTableLayout({
    columns: props.columns,
    widths: columnsState.widths.value,
    visibility: columnsState.visibility.value,
    selectable: showSelCol.value,
    showIndex: showIdxCol.value,
    flexOverrides: columnsState.flexOverrides.value,
    preview: resize.preview.value,
    availableWidth: availableWidth.value,
  }),
);

const gridSides = computed(() => resolveGridBorders(layout.value.items));

function gridClasses(itemIndex: number): Record<string, boolean> {
  const side = gridSides.value[itemIndex];
  if (side === 'left') return { 'is-grid-left': true };
  if (side === 'right') return { 'is-grid-right': true };
  return {};
}

let warnedMissingKey = false;
const reportedDuplicateKeys = new Set<string>();

function reportMissingKey(): void {
  if (!import.meta.env.DEV || warnedMissingKey) return;
  warnedMissingKey = true;
  console.error('[table] rowKey 缺失或为空，已退回行下标作为 key');
}

watch(
  () => layout.value.duplicateKeys,
  (keys) => {
    if (!import.meta.env.DEV) return;
    for (const key of keys) {
      if (reportedDuplicateKeys.has(key)) continue;
      reportedDuplicateKeys.add(key);
      console.error(`[table] 列 key 重复：${key}`);
    }
  },
  { immediate: true },
);

function keyOf(row: Row, index: number): string {
  const selector = props.rowKey;
  const raw =
    typeof selector === 'function'
      ? selector(row)
      : (row as Record<string, unknown>)[selector];
  if (raw === null || raw === undefined || raw === '') {
    reportMissingKey();
    return String(index);
  }
  return String(raw);
}

const rowEntries = computed(() =>
  props.data.map((row, index) => ({ row, index, key: keyOf(row, index) })),
);

const startIndexValue = computed(() => props.startIndex ?? 1);

const selectedSet = computed(() => new Set(props.selectedKeys ?? []));
const pageKeys = computed(() => rowEntries.value.map((entry) => entry.key));
const selectPhase = computed(() => pageSelectionPhase(pageKeys.value, selectedSet.value));
const selectAllChecked = computed(() => selectPhase.value === 'all');
const selectAllIndeterminate = computed(() => selectPhase.value === 'some');

function onSelectAllChange(): void {
  if (pageKeys.value.length === 0) return;
  emit('update:selectedKeys', togglePageSelection(props.selectedKeys ?? [], pageKeys.value));
}

function onRowToggle(key: string): void {
  emit('update:selectedKeys', toggleRowSelection(props.selectedKeys ?? [], key));
}

function isActiveRow(key: string): boolean {
  return props.activeRowKey != null && String(props.activeRowKey) === key;
}

function cellTextOf(row: Row, column: DataTableColumn<Row>): string {
  if (column.format) return column.format(row) ?? '';
  const value = (row as Record<string, unknown>)[String(column.key)];
  return value == null ? '' : String(value);
}

function itemText(row: Row, item: TableLayoutItem<Row>): string {
  return item.column ? cellTextOf(row, item.column) : '';
}

function slotOf(item: TableLayoutItem<Row>): string {
  return item.column?.slot ?? '';
}

function alignClass(align: TableColumnAlign | undefined): string | undefined {
  if (align === 'center') return 'ta-center';
  if (align === 'right') return 'ta-right';
  return undefined;
}

function pinClasses(
  item: TableLayoutItem<Row>,
  itemIndex: number,
): Record<string, boolean> {
  return {
    'is-pin-left': item.pin === 'left',
    'is-pin-right': item.pin === 'right',
    'is-pin-left-edge': itemIndex === layout.value.leftEdgeIndex,
    'is-pin-right-edge': itemIndex === layout.value.rightEdgeIndex,
  };
}

function stickyStyle(item: TableLayoutItem<Row>): Record<string, string> | undefined {
  if (item.offset == null) return undefined;
  const value = `${Math.round(item.offset)}px`;
  return item.pin === 'left' ? { left: value } : { right: value };
}

function onRowClick(entry: { row: Row; index: number }): void {
  emit('rowClick', entry.row, entry.index);
}

function onRowHover(entry: { row: Row; index: number }): void {
  emit('rowHover', entry.row, entry.index);
}

function onRowDblclick(event: MouseEvent, entry: { row: Row; index: number }): void {
  const target = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-col]');
  emit('rowDblclick', entry.row, entry.index, target?.dataset.col);
}

const INTERACTIVE_SELECTOR =
  'button, a, input, textarea, select, label, [role="button"], [contenteditable="true"]';

function isInteractiveTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(INTERACTIVE_SELECTOR) !== null;
}

function isCellActive(rowKey: string, columnKey: string): boolean {
  return highlightEnabled.value && isSameActiveCell(activeCell.value, rowKey, columnKey);
}

function onCellPointerDown(
  event: PointerEvent,
  entry: { row: Row; index: number; key: string },
  item: TableLayoutItem<Row>,
): void {
  if (!highlightEnabled.value) return;
  if (event.button !== 0) return;
  if (item.kind !== 'data' || item.column == null) return;
  if (isInteractiveTarget(event.target)) return;
  activeCell.value = { rowKey: entry.key, columnKey: item.key };
}

function onCellClick(
  event: MouseEvent,
  entry: { row: Row; index: number },
  item: TableLayoutItem<Row>,
): void {
  if (item.kind !== 'data' || item.column == null) return;
  if (isInteractiveTarget(event.target)) return;
  emit('cellClick', entry.row, entry.index, item.key);
}

function onDocPointerDown(event: PointerEvent): void {
  if (event.button !== 0) return;
  const current = activeCell.value;
  if (!current) return;
  const target = event.target instanceof Element ? event.target : null;
  if (target) {
    const td = target.closest<HTMLTableCellElement>('td[data-col]');
    if (td) {
      const tr = td.closest<HTMLTableRowElement>('tr');
      if (tr?.dataset.rowKey === current.rowKey && td.dataset.col === current.columnKey) return;
    }
  }
  activeCell.value = null;
}

function onDocKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') activeCell.value = null;
}

let docListening = false;

function syncActiveCellListeners(): void {
  if (typeof document === 'undefined') return;
  const shouldListen = highlightEnabled.value && activeCell.value !== null;
  if (shouldListen === docListening) return;
  docListening = shouldListen;
  if (shouldListen) {
    document.addEventListener('pointerdown', onDocPointerDown, true);
    document.addEventListener('keydown', onDocKeydown, true);
  } else {
    document.removeEventListener('pointerdown', onDocPointerDown, true);
    document.removeEventListener('keydown', onDocKeydown, true);
  }
}

watch(highlightEnabled, (enabled) => {
  if (!enabled) activeCell.value = null;
});
watch([activeCell, highlightEnabled], syncActiveCellListeners);

onBeforeUnmount(() => {
  cancelPendingScrollRestore();
  if (!docListening) return;
  document.removeEventListener('pointerdown', onDocPointerDown, true);
  document.removeEventListener('keydown', onDocKeydown, true);
  docListening = false;
});

const scrollSnapshot = { top: 0, left: 0 };
const viewportState = { clientHeight: 0, atBottom: false };
let restoreToken = 0;
let restoreFrame: number | null = null;

function cancelPendingScrollRestore(): void {
  restoreToken += 1;
  if (restoreFrame !== null) {
    cancelAnimationFrame(restoreFrame);
    restoreFrame = null;
  }
}

function recordViewportState(): void {
  const el = wrapEl.value;
  if (!el || !el.isConnected) return;
  viewportState.clientHeight = el.clientHeight;
  viewportState.atBottom =
    el.scrollHeight - el.scrollTop - el.clientHeight <= SCROLL_OVERFLOW_EPSILON;
}

function refreshEdges(): void {
  const el = wrapEl.value;
  if (!el || !el.isConnected) return;
  const edges = resolveScrollEdges({
    offset: el.scrollLeft,
    viewport: el.clientWidth,
    content: el.scrollWidth,
  });
  scrolledX.value = edges.scrolled;
  atEndX.value = edges.atEnd;
  scrollSnapshot.top = el.scrollTop;
  scrollSnapshot.left = el.scrollLeft;
}

const dpr = ref(typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1);

const metrics = computed(() =>
  resolveTableMetrics(props.rowHeight, props.headerHeight, props.cellPaddingX),
);

function updateDpr(): void {
  const next = window.devicePixelRatio || 1;
  if (next !== dpr.value) dpr.value = next;
}

const stripMode = computed(() => props.scrollbarMode === 'strip');
const horizontalOverflow = computed(
  () =>
    stripMode.value &&
    availableWidth.value !== null &&
    availableWidth.value > 0 &&
    layout.value.totalWidth > availableWidth.value,
);

watch(
  () => [stripMode.value, horizontalOverflow.value] as const,
  ([strip, overflow]) => {
    emit('horizontalOverflowChange', strip && overflow);
  },
);

function scrollbarVar(value: number): number | null {
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.round(value);
}

const rootStyle = computed<CSSProperties>(() => {
  const style: Record<string, string> = {
    ...tableThemeVars,
    '--pt-row-h': `${metrics.value.rowHeight}px`,
    '--pt-head-h': `${metrics.value.headerHeight}px`,
    '--pt-cell-pad-x': `${metrics.value.cellPaddingX}px`,
    '--pt-resize-line-width': `${snappedLineWidth(dpr.value)}px`,
    '--pt-cell-active-ring-width': `${snappedLineWidth(dpr.value, 1)}px`,
    '--pt-grid-line-width': `${snappedLineWidth(dpr.value, 1)}px`,
    '--pt-border-line-width': `${snappedLineWidth(dpr.value, 1)}px`,
  };
  const barSize = scrollbarVar(props.scrollbarSize);
  const barGutter = scrollbarVar(props.scrollbarGutter);
  const barRadius = scrollbarVar(props.scrollbarRadius);
  if (barSize !== null) style['--pt-scroll-bar-size'] = `${barSize}px`;
  if (barGutter !== null) style['--pt-scroll-gutter'] = `${barGutter}px`;
  if (barRadius !== null) style['--pt-scroll-thumb-radius'] = `${barRadius}px`;
  if (showSelCol.value) style['--pt-sel-w'] = `${SELECTION_COLUMN_WIDTH}px`;
  if (showIdxCol.value) style['--pt-idx-w'] = `${INDEX_COLUMN_WIDTH}px`;
  return style as CSSProperties;
});

function measureContainerWidth(): void {
  const el = wrapEl.value;
  if (!el) return;
  if (el.clientWidth > 0) availableWidth.value = el.clientWidth;
}

function refreshGeometry(): void {
  refreshEdges();
  measureContainerWidth();
}

function handleWrapResize(): void {
  const el = wrapEl.value;
  if (!el || !el.isConnected) return;
  const previousHeight = viewportState.clientHeight;
  const wasAtBottom = viewportState.atBottom;
  refreshGeometry();
  if (el.clientHeight !== previousHeight && wasAtBottom) {
    el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight);
  }
  refreshEdges();
  refreshAllScrollbars();
  recordViewportState();
}

function handleWrapScroll(): void {
  refreshEdges();
  recordViewportState();
}

useEventListener(wrapEl, 'scroll', handleWrapScroll, { passive: true });
useEventListener(window, 'resize', updateDpr);
useResizeObserver(wrapEl, handleWrapResize);
useResizeObserver(tableEl, refreshEdges);
function refreshAllScrollbars(): void {
  scrollbarsRef.value?.refresh();
  vScrollbarsRef.value?.refresh();
  hScrollbarsRef.value?.refresh();
}
watch(
  () => [layout.value.totalWidth, props.scrollbarMode] as const,
  () => {
    refreshEdges();
    refreshAllScrollbars();
  },
  { flush: 'post' },
);
onMounted(() => {
  refreshGeometry();
  recordViewportState();
});

function applyScrollTarget(target: { top: number; left: number }): boolean {
  const el = wrapEl.value;
  if (!el || !el.isConnected) return false;
  el.scrollTop = target.top;
  el.scrollLeft = target.left;
  const appliedTop = el.scrollTop;
  const appliedLeft = el.scrollLeft;
  const unresolved = target.top - appliedTop > 1 || target.left - appliedLeft > 1;
  refreshEdges();
  if (unresolved) {
    scrollSnapshot.top = target.top;
    scrollSnapshot.left = target.left;
  }
  refreshAllScrollbars();
  recordViewportState();
  return !unresolved;
}

function restoreScrollPosition(): void {
  if (scrollSnapshot.top === 0 && scrollSnapshot.left === 0) return;
  const target = { top: scrollSnapshot.top, left: scrollSnapshot.left };
  cancelPendingScrollRestore();
  const token = restoreToken;
  if (applyScrollTarget(target)) return;
  const scheduleFrameRetry = (attempt: number): void => {
    restoreFrame = requestAnimationFrame(() => {
      restoreFrame = null;
      if (token !== restoreToken) return;
      if (applyScrollTarget(target)) return;
      if (attempt >= 2) {
        scrollSnapshot.top = wrapEl.value?.scrollTop ?? 0;
        scrollSnapshot.left = wrapEl.value?.scrollLeft ?? 0;
        return;
      }
      scheduleFrameRetry(attempt + 1);
    });
  };
  void nextTick(() => {
    if (token !== restoreToken) return;
    if (applyScrollTarget(target)) return;
    scheduleFrameRetry(0);
  });
}

onActivated(() => {
  restoreScrollPosition();
});

onDeactivated(() => {
  cancelPendingScrollRestore();
  const el = wrapEl.value;
  if (el?.isConnected) {
    scrollSnapshot.top = el.scrollTop;
    scrollSnapshot.left = el.scrollLeft;
  }
});

const rowKeysSig = computed(() => JSON.stringify(rowEntries.value.map((entry) => entry.key)));
const columnKeysSig = computed(() => JSON.stringify(layout.value.dataColumns.map((item) => item.key)));

watch([rowKeysSig, columnKeysSig], () => {
  const current = activeCell.value;
  if (!current) return;
  const rowKeys = rowEntries.value.map((entry) => entry.key);
  const columnKeys = layout.value.dataColumns.map((item) => item.key);
  if (!activeCellStillVisible(current, rowKeys, columnKeys)) activeCell.value = null;
});

const exposed = {
  getVisibleColumns(): DataTableVisibleColumn[] {
    return layout.value.dataColumns.map((item) => ({ key: item.key, title: item.title }));
  },
  scrollToTop(): void {
    cancelPendingScrollRestore();
    scrollSnapshot.top = 0;
    const el = wrapEl.value;
    if (el) {
      el.scrollTop = 0;
      scrollSnapshot.left = el.scrollLeft;
      refreshEdges();
      refreshAllScrollbars();
      recordViewportState();
    }
  },
  clearActiveCell(): void {
    activeCell.value = null;
  },
  resetWidths(): void {
    columnsState.resetWidths();
  },
} satisfies DataTableInstance;

defineExpose(exposed);
</script>

<template>
  <div
    class="pt-root mode-display"
    :class="{
      'is-auto': height === 'auto',
      'is-loading': loading,
      'is-grid-lines': gridLines,
      'is-bordered': bordered,
      'is-strip-scrollbars': stripMode,
      'is-scrolled-x': scrolledX,
      'is-scroll-end-x': atEndX,
    }"
    :style="rootStyle"
  >
    <div class="pt-body">
      <div class="pt-main">
        <div class="pt-viewport">
        <div
          ref="wrapEl"
          class="pt-wrap"
        >
          <table
            ref="tableEl"
            class="pt-table"
            :style="{ minWidth: `${layout.totalWidth}px` }"
          >
            <caption class="sr-only">
              {{ caption }}
            </caption>
            <colgroup>
              <template
                v-for="item in layout.items"
                :key="`col-${item.key}`"
              >
                <col
                  v-if="item.kind === 'filler'"
                  class="pt-col-filler"
                >
                <col
                  v-else
                  :style="{ width: `${item.width}px` }"
                >
              </template>
            </colgroup>
            <thead>
              <tr>
                <template
                  v-for="(item, itemIndex) in layout.items"
                  :key="`head-${item.key}`"
                >
                  <th
                    v-if="item.kind === 'select'"
                    class="pt-lead pt-sel-head"
                    :class="[pinClasses(item, itemIndex), gridClasses(itemIndex)]"
                    :style="stickyStyle(item)"
                  >
                    <n-checkbox
                      :checked="selectAllChecked"
                      :indeterminate="selectAllIndeterminate"
                      :disabled="rowEntries.length === 0"
                      @update:checked="onSelectAllChange"
                    />
                  </th>
                  <th
                    v-else-if="item.kind === 'index'"
                    class="pt-lead pt-idx"
                    :class="[pinClasses(item, itemIndex), gridClasses(itemIndex)]"
                    :style="stickyStyle(item)"
                  >
                    <column-settings
                      v-if="showPanel"
                      :columns="columnsState.panelColumns.value"
                      :can-reset="columnsState.canReset.value"
                      @toggle="columnsState.toggleColumn"
                      @reset="columnsState.resetVisibility"
                    />
                    <template v-else>
                      #
                    </template>
                  </th>
                  <th
                    v-else-if="item.kind === 'filler'"
                    class="pt-filler"
                  />
                  <th
                    v-else
                    class="pt-th"
                    :class="[alignClass(item.align), pinClasses(item, itemIndex), gridClasses(itemIndex)]"
                    :style="stickyStyle(item)"
                  >
                    <div class="pt-th-comp">
                      <span
                        class="pt-th-label"
                        :title="item.title"
                      >{{ item.title }}</span>
                    </div>
                    <button
                      v-if="item.resizable"
                      type="button"
                      class="pt-resizer"
                      :class="{
                        'is-left': item.pin === 'right',
                        'is-resizing': resize.preview.value?.key === item.key,
                      }"
                      tabindex="-1"
                      @click.stop
                      @pointerdown.stop="resize.onResizeStart($event, item)"
                      @dblclick.stop="resize.onHandleDblclick($event, item)"
                    />
                  </th>
                </template>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="entry in rowEntries"
                :key="entry.key"
                :data-row-key="entry.key"
                :class="[
                  {
                    'is-selected': selectedSet.has(entry.key),
                    'is-row-active': isActiveRow(entry.key),
                  },
                  rowClass?.(entry.row),
                ]"
                @click="onRowClick(entry)"
                @mouseenter="onRowHover(entry)"
                @dblclick="onRowDblclick($event, entry)"
              >
                <template
                  v-for="(item, itemIndex) in layout.items"
                  :key="`cell-${entry.key}-${item.key}`"
                >
                  <td
                    v-if="item.kind === 'select'"
                    class="pt-lead pt-sel-cell"
                    :class="[pinClasses(item, itemIndex), gridClasses(itemIndex)]"
                    :style="stickyStyle(item)"
                    @click.stop
                    @dblclick.stop
                  >
                    <n-checkbox
                      :checked="selectedSet.has(entry.key)"
                      @update:checked="() => onRowToggle(entry.key)"
                    />
                  </td>
                  <td
                    v-else-if="item.kind === 'index'"
                    class="pt-lead pt-idx"
                    :class="[pinClasses(item, itemIndex), gridClasses(itemIndex)]"
                    :style="stickyStyle(item)"
                  >
                    <span class="pt-idx-num">{{ startIndexValue + entry.index }}</span>
                  </td>
                  <td
                    v-else-if="item.kind === 'filler'"
                    class="pt-filler"
                  />
                  <td
                    v-else
                    :data-col="item.key"
                    class="pt-cell"
                    :class="[
                      alignClass(item.align),
                      pinClasses(item, itemIndex),
                      gridClasses(itemIndex),
                      {
                        'is-slot': slotOf(item) !== '',
                        'is-cell-active': isCellActive(entry.key, item.key),
                      },
                    ]"
                    :style="stickyStyle(item)"
                    @pointerdown="onCellPointerDown($event, entry, item)"
                    @click="onCellClick($event, entry, item)"
                  >
                    <div class="pt-cell-inner">
                      <slot
                        v-if="slotOf(item) !== ''"
                        :name="slotOf(item)"
                        :row="entry.row"
                        :index="entry.index"
                      />
                      <span
                        v-else
                        class="pt-text"
                        :class="{ 'is-blank': itemText(entry.row, item) === '' }"
                        :title="itemText(entry.row, item)"
                      >
                        {{ itemText(entry.row, item) }}
                      </span>
                    </div>
                  </td>
                </template>
              </tr>
            </tbody>
          </table>
        </div>
        <div
          v-if="!loading && rowEntries.length === 0"
          class="pt-empty"
        >
          <slot name="empty">
            <n-empty :description="empty" />
          </slot>
        </div>
        <div
          v-if="loading"
          class="pt-loading"
        >
          <n-spin />
        </div>
        <table-scrollbars
          v-if="!stripMode"
          ref="scrollbarsRef"
          trigger="hover"
          :wrap-el="wrapEl"
        />
        </div>
        <div
          v-if="stripMode"
          class="pt-vstrip-lane"
        >
          <table-scrollbars
            ref="vScrollbarsRef"
            mode="strip"
            axis="vertical"
            :wrap-el="wrapEl"
          />
        </div>
      </div>
      <table-scrollbars
        v-if="stripMode"
        ref="hScrollbarsRef"
        mode="strip"
        axis="horizontal"
        :wrap-el="wrapEl"
      />
    </div>
  </div>
</template>

<style scoped src="./data-table.css"></style>
