<script setup lang="ts" generic="Row extends object">
import { computed, onMounted, ref, watch, type CSSProperties } from 'vue';
import { useEventListener, useResizeObserver } from '@vueuse/core';
import { NCheckbox, NEmpty, NSpin } from 'naive-ui';
import TableScrollbars from '../shared/TableScrollbars.vue';
import ColumnSettings from './ColumnSettings.vue';
import {
  INDEX_COLUMN_WIDTH,
  SELECTION_COLUMN_WIDTH,
  resolveTableLayout,
} from './columns';
import {
  pageSelectionPhase,
  togglePageSelection,
  toggleRowSelection,
} from './selection';
import { tableThemeVars } from './theme';
import { snappedLineWidth } from './resize';
import { useColumnResize } from './use-column-resize';
import { useTableColumns } from './use-columns';
import type { DataTableInstance } from './instance';
import type {
  DataTableColumn,
  DataTableRowKey,
  DataTableVisibleColumn,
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
    columnSettings?: boolean;
    persistenceKey?: string;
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
    columnSettings: true,
    persistenceKey: undefined,
  },
);

const emit = defineEmits<{
  'update:selectedKeys': [keys: string[]];
  rowClick: [row: Row, index: number];
  rowDblclick: [row: Row, index: number, key: string | undefined];
}>();

defineSlots<{
  [name: string]: (slotProps: { row: Row; index: number }) => unknown;
}>();

const wrapEl = ref<HTMLDivElement | null>(null);
const tableEl = ref<HTMLTableElement | null>(null);
const theadEl = ref<HTMLTableSectionElement | null>(null);
const scrollbarsRef = ref<InstanceType<typeof TableScrollbars> | null>(null);
const headerHeight = ref(47);

const scrolledX = ref(false);
const atEndX = ref(true);

const columnsState = useTableColumns<Row>({
  columns: () => props.columns,
  persistenceKey: props.persistenceKey,
});

const resize = useColumnResize<Row>({
  onCommit: (key, width) => columnsState.setWidth(key, width),
  onReset: (key) => columnsState.resetWidth(key),
});

const effectiveWidths = computed<Record<string, number>>(() => {
  const preview = resize.preview.value;
  if (!preview) return columnsState.widths.value;
  return { ...columnsState.widths.value, [preview.key]: preview.width };
});

const showSelCol = computed(() => props.selectable === true);
const showIdxCol = computed(
  () => props.showIndex === true || (props.columnSettings === true && props.columns.length > 0),
);
const showPanel = computed(
  () => props.columnSettings === true && props.columns.length > 0,
);

const layout = computed(() =>
  resolveTableLayout({
    columns: props.columns,
    widths: effectiveWidths.value,
    visibility: columnsState.visibility.value,
    selectable: showSelCol.value,
    showIndex: showIdxCol.value,
  }),
);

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

function onRowDblclick(event: MouseEvent, entry: { row: Row; index: number }): void {
  const target = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-col]');
  emit('rowDblclick', entry.row, entry.index, target?.dataset.col);
}

function refreshEdges(): void {
  const el = wrapEl.value;
  if (!el) return;
  scrolledX.value = el.scrollLeft > 0;
  atEndX.value = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1;
}

function measureHeader(): void {
  const height = theadEl.value?.getBoundingClientRect().height ?? 0;
  if (!Number.isFinite(height) || height <= 0) return;
  headerHeight.value = Math.round(height * 10) / 10;
}

const dpr = ref(typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1);

function updateDpr(): void {
  const next = window.devicePixelRatio || 1;
  if (next !== dpr.value) dpr.value = next;
}

const rootStyle = computed<CSSProperties>(() => {
  const style: Record<string, string> = {
    ...tableThemeVars,
    '--pt-row-h': `${headerHeight.value}px`,
    '--pt-resize-line-width': `${snappedLineWidth(dpr.value)}px`,
  };
  if (showSelCol.value) style['--pt-sel-w'] = `${SELECTION_COLUMN_WIDTH}px`;
  if (showIdxCol.value) style['--pt-idx-w'] = `${INDEX_COLUMN_WIDTH}px`;
  return style as CSSProperties;
});

useEventListener(wrapEl, 'scroll', refreshEdges, { passive: true });
useEventListener(window, 'resize', updateDpr);
useResizeObserver(wrapEl, refreshEdges);
useResizeObserver(tableEl, refreshEdges);
useResizeObserver(theadEl, measureHeader);
watch(headerHeight, () => scrollbarsRef.value?.refresh(), { flush: 'post' });
onMounted(() => {
  refreshEdges();
  measureHeader();
});

const exposed = {
  getVisibleColumns: (): DataTableVisibleColumn[] =>
    layout.value.dataColumns.map((item) => ({ key: item.key, title: item.title })),
  scrollToTop: (): void => {
    const el = wrapEl.value;
    if (el) el.scrollTop = 0;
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
      'is-scrolled-x': scrolledX,
      'is-scroll-end-x': atEndX,
    }"
    :style="rootStyle"
  >
    <div class="pt-body">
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
            <thead ref="theadEl">
              <tr>
                <template
                  v-for="(item, itemIndex) in layout.items"
                  :key="`head-${item.key}`"
                >
                  <th
                    v-if="item.kind === 'select'"
                    class="pt-lead pt-sel-head"
                    :class="pinClasses(item, itemIndex)"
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
                    :class="pinClasses(item, itemIndex)"
                    :style="stickyStyle(item)"
                  >
                    <column-settings
                      v-if="showPanel"
                      :columns="columnsState.panelColumns.value"
                      :can-reset="columnsState.canReset.value"
                      @toggle="columnsState.toggleColumn"
                      @reset="columnsState.resetColumns"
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
                    :class="[alignClass(item.align), pinClasses(item, itemIndex)]"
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
                :class="[
                  {
                    'is-selected': selectedSet.has(entry.key),
                    'is-row-active': isActiveRow(entry.key),
                  },
                  rowClass?.(entry.row),
                ]"
                @click="onRowClick(entry)"
                @dblclick="onRowDblclick($event, entry)"
              >
                <template
                  v-for="(item, itemIndex) in layout.items"
                  :key="`cell-${entry.key}-${item.key}`"
                >
                  <td
                    v-if="item.kind === 'select'"
                    class="pt-lead pt-sel-cell"
                    :class="pinClasses(item, itemIndex)"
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
                    :class="pinClasses(item, itemIndex)"
                    :style="stickyStyle(item)"
                  >
                    <span class="pt-idx-num">{{ startIndex + entry.index }}</span>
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
                      { 'is-slot': slotOf(item) !== '' },
                    ]"
                    :style="stickyStyle(item)"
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
          <n-empty :description="empty" />
        </div>
        <div
          v-if="loading"
          class="pt-loading"
        >
          <n-spin />
        </div>
      </div>
      <table-scrollbars
        ref="scrollbarsRef"
        trigger="hover"
        :wrap-el="wrapEl"
      />
    </div>
  </div>
</template>

<style scoped src="./data-table.css"></style>
