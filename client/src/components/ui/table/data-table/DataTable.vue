<script setup lang="ts" generic="Row extends object">
import { computed, ref, watch } from 'vue';
import { NCheckbox, NPagination } from 'naive-ui';
import AppIcon from '@/components/ui/app-icon/AppIcon.vue';
import { DEFAULT_PAGE_SIZE, PAGE_SIZE_OPTIONS } from '@/utils/pagination';
import { createColumnLayoutState } from '../core/state';
import { scrollAnchorOf, shouldResetScroll } from '../core/scroll-policy';
import { rowKeyOf } from '../core/selection';
import type { DisplayColumn } from '../core/column';
import type { RowKeySelector, TableSorterState, TableSummarySegment } from '../core/types';
import ColumnSettingsPanel from '../shared/ColumnSettingsPanel.vue';
import TableScrollbars from '../shared/TableScrollbars.vue';
import TableSummaryBar from '../shared/TableSummaryBar.vue';
import { useColumnLayout } from '../shared/use-column-layout';
import type { PanelColumn, PanelLayout } from '../shared/col-settings-types';
import { useStickyShadow } from '../shared/use-sticky-shadow';
import { useTableViewport } from '../shared/use-table-viewport';
import { useDisplayControls, type DataTablePagination } from './use-display-controls';
import type { DataTableInstance } from './instance';

defineOptions({ name: 'DataTable' });

const SEL_COL_WIDTH = 40;
const IDX_DISPLAY_WIDTH = 48;

const props = withDefaults(
  defineProps<{
    data: Row[];
    columns: DisplayColumn<Row>[];
    caption?: string;
    rowKey?: RowKeySelector<Row>;
    loading?: boolean;
    empty?: string;
    persistenceKey?: string;
    columnSettings?: boolean;
    autoBaseline?: boolean;
    sorter?: TableSorterState | null;
    remote?: boolean;
    selectable?: boolean;
    selectedKeys?: string[];
    activeRowKey?: string | null;
    rowClass?: (row: Row) => string | undefined;
    pagination?: DataTablePagination | false;
    page?: number;
    pageSize?: number;
    showIndex?: boolean;
    summary?: TableSummarySegment[];
    summaryLabel?: string;
    summaryNote?: string;
  }>(),
  {
    caption: '数据列表',
    loading: false,
    empty: '暂无数据',
    rowKey: undefined,
    persistenceKey: undefined,
    columnSettings: true,
    autoBaseline: true,
    sorter: undefined,
    remote: false,
    selectable: false,
    selectedKeys: undefined,
    activeRowKey: undefined,
    rowClass: undefined,
    pagination: undefined,
    page: undefined,
    pageSize: undefined,
    showIndex: false,
    summary: undefined,
    summaryLabel: '合计',
    summaryNote: undefined,
  },
);

const emit = defineEmits<{
  'update:sorter': [v: TableSorterState | null];
  'update:selectedKeys': [keys: string[]];
  selectionChange: [keys: string[], rows: Row[]];
  'update:page': [page: number];
  'update:pageSize': [pageSize: number];
  rowClick: [row: Row, index: number];
  rowDblclick: [row: Row, index: number, key: string | undefined];
  columnWidthChange: [change: { key: string; width: number | null }];
  columnVisibilityChange: [hiddenKeys: string[]];
  columnOrderChange: [keys: string[]];
}>();

defineSlots<{
  [name: string]: (props: { row: Row; index: number }) => unknown;
}>();

const showSelCol = computed(() => props.selectable === true);
const showIdxCol = computed(() => props.showIndex === true || props.columnSettings === true);

let idxDigitWidthCache: number | null = null;
function idxDigitWidth(): number {
  if (idxDigitWidthCache == null) {
    const ctx = document.createElement('canvas').getContext('2d');
    if (!ctx) return 8;
    ctx.font = `14px ${getComputedStyle(document.documentElement).fontFamily}`;
    let w = 8;
    for (const ch of '0123456789') w = Math.max(w, ctx.measureText(ch).width);
    idxDigitWidthCache = w;
  }
  return idxDigitWidthCache;
}

const rootEl = ref<HTMLElement | null>(null);
const wrapEl = ref<HTMLDivElement | null>(null);
const tableEl = ref<HTMLTableElement | null>(null);
const scrollbarsRef = ref<InstanceType<typeof TableScrollbars> | null>(null);

const layout = createColumnLayoutState({
  columns: () => props.columns,
  persistenceKey: props.persistenceKey,
});

const baselines = ref<Record<string, number>>({});
function setBaselineWidths(entries: Record<string, number>): void {
  baselines.value = { ...baselines.value, ...entries };
}

const columnByKey = computed(
  () => new Map(props.columns.map((col) => [col.key as string, col])),
);

const displayColumns = computed(() =>
  layout.renderKeys.value
    .map((key) => columnByKey.value.get(key))
    .filter((col): col is DisplayColumn<Row> => col != null),
);

function cssWidthOf(col: DisplayColumn<Row>): string | undefined {
  const override = layout.widths.value[col.key as string];
  if (override != null) return `${override}px`;
  if (typeof col.width === 'string') return col.width || undefined;
  if (typeof col.width === 'number') {
    if (!col.lockWidth && baselines.value[col.key as string] != null) {
      return `${baselines.value[col.key as string]}px`;
    }
    return `${col.width}px`;
  }
  return undefined;
}

function widthPxOf(col: DisplayColumn<Row>): number | null {
  const css = cssWidthOf(col);
  if (css?.endsWith('px')) return Number.parseFloat(css);
  return null;
}

const idxColWidth = computed(() => {
  const maxValue = controls.viewRows.value.length;
  const digits = String(Math.max(1, maxValue)).length;
  const needed = 12 * 2 + digits * idxDigitWidth();
  return Math.max(IDX_DISPLAY_WIDTH, Math.ceil(needed / 4) * 4);
});

const leadWidthPx = computed(
  () => (showSelCol.value ? SEL_COL_WIDTH : 0) + (showIdxCol.value ? idxColWidth.value : 0),
);

function cellTextOf(row: Row, col: DisplayColumn<Row>): string {
  if (col.format) return col.format(row);
  const v = (row as Record<string, unknown>)[col.key as string];
  return v == null ? '' : String(v);
}

const controls = useDisplayControls<Row>({
  data: () => props.data,
  columns: () => props.columns,
  rowKey: () => props.rowKey,
  remote: () => props.remote === true,
  pagination: () => props.pagination,
  sorter: () => props.sorter,
  selectedKeys: () => props.selectedKeys,
  page: () => props.page,
  pageSize: () => props.pageSize,
  emitSorter: (v) => emit('update:sorter', v),
  emitSelectedKeys: (keys) => emit('update:selectedKeys', keys),
  emitSelectionChange: (keys, rows) => emit('selectionChange', keys, rows),
  emitPage: (page) => emit('update:page', page),
  emitPageSize: (pageSize) => emit('update:pageSize', pageSize),
  defaultPageSize:
    typeof props.pagination === 'object'
      ? (props.pagination.pageSize ?? DEFAULT_PAGE_SIZE)
      : DEFAULT_PAGE_SIZE,
  localPageSizeOf: () =>
    typeof props.pagination === 'object' ? props.pagination.pageSize : undefined,
});

const panelColumns = computed<PanelColumn[]>(() =>
  layout.orderedKeys.value
    .map((key) => columnByKey.value.get(key))
    .filter((col): col is DisplayColumn<Row> => col != null)
    .map((col) => ({
      col: {
        key: col.key as string,
        title: col.title,
        hideable: col.hideable,
        movable: col.movable,
      },
      pinned: layout.pinning.value.left.includes(col.key as string)
        ? 'left'
        : layout.pinning.value.right.includes(col.key as string)
          ? 'right'
          : false,
    })),
);

const hiddenKeys = computed(
  () => new Set(layout.orderedKeys.value.filter((key) => !layout.visibleKeys.value.has(key))),
);

function commitHidden(keys: string[]): void {
  layout.setHiddenKeys(keys);
  emit('columnVisibilityChange', keys);
}

function onPanelToggle(key: string): void {
  const hidden = layout.orderedKeys.value.filter((k) => !layout.visibleKeys.value.has(k));
  const next = hidden.includes(key) ? hidden.filter((k) => k !== key) : [...hidden, key];
  commitHidden(next);
}

function applyPanelLayout(zones: PanelLayout): void {
  layout.commitPanelLayout(zones);
  emit('columnOrderChange', layout.renderKeys.value);
}

const engine = {
  pinOf: (key: string): 'left' | 'right' | null =>
    layout.pinning.value.left.includes(key)
      ? 'left'
      : layout.pinning.value.right.includes(key)
        ? 'right'
        : null,
  widthOf: cssWidthOf,
  commitWidths: (entries: Record<string, number>) => {
    for (const [key, width] of Object.entries(entries)) {
      layout.setWidth(key, width);
      emit('columnWidthChange', { key, width });
    }
  },
  resetWidth: (key: string) => layout.setWidth(key, null),
  setBaselineWidths,
  panelColumns,
  setPin: (key: string, pos: 'left' | 'right' | null) => layout.setPin(key, pos),
  applyPanelLayout,
  resetColumns: () => layout.reset(),
};

const columnLayout = useColumnLayout<Row, DisplayColumn<Row>>({
  columns: displayColumns,
  engine,
  data: () => props.data,
  cellText: () => cellTextOf,
  tableEl,
  wrapEl,
  leadWidthPx,
  showSelCol: props.selectable === true,
  showIdxCol: showIdxCol.value,
  isEntry: false,
  autoBaseline: props.autoBaseline === true,
  onLayoutChange: () => () => {
    sticky.refreshEdges();
    scrollbarsRef.value?.refresh();
  },
});

const sticky = useStickyShadow({
  columns: displayColumns,
  pinOf: engine.pinOf,
  widthPxOf: (key) => widthPxOf(columnByKey.value.get(key) as DisplayColumn<Row>),
  relayout: columnLayout.resize.relayout,
  rootEl,
  wrapEl,
  tableEl,
  showSelCol: props.selectable === true,
  showIdxCol: showIdxCol.value,
});

const viewport = useTableViewport({
  wrapEl,
  refresh: () => {
    sticky.refreshEdges();
    scrollbarsRef.value?.refresh();
  },
});

let scrollAnchor = scrollAnchorOf({
  page: controls.pageModel.value,
  pageSize: controls.pageSizeModel.value,
  sorter: controls.sorterModel.value,
});

watch(
  () =>
    scrollAnchorOf({
      page: controls.pageModel.value,
      pageSize: controls.pageSizeModel.value,
      sorter: controls.sorterModel.value,
    }),
  (next) => {
    if (!shouldResetScroll(scrollAnchor, next)) return;
    scrollAnchor = next;
    viewport.scrollToTop();
  },
);

watch(
  () => controls.viewRows.value,
  () => viewport.refreshAfterLayout(),
  { flush: 'post' },
);

function isActiveRow(rowId: string): boolean {
  return props.activeRowKey != null && String(props.activeRowKey) === rowId;
}

function alignClass(align?: 'left' | 'center' | 'right'): string | undefined {
  return align === 'center' ? 'ta-center' : align === 'right' ? 'ta-right' : undefined;
}

function rowDblclickKey(e: MouseEvent): string | undefined {
  const target = (e.target as HTMLElement).closest<HTMLElement>('[data-col]');
  return target?.dataset.col;
}

function onPageUpdate(page: number): void {
  controls.pageModel.value = page;
}

function onPageSizeUpdate(pageSize: number): void {
  controls.pageSizeModel.value = pageSize;
}

const exposed = {
  getVisibleColumns: (): DisplayColumn<Row>[] => [...displayColumns.value],
  getSelectedRows: (): Row[] => {
    const set = controls.selectedSet.value;
    return props.data.filter((row, index) => set.has(rowKeyOf(row, props.rowKey, index)));
  },
  clearSorter: (): void => controls.clearSorter(),
  scrollToTop: (): void => viewport.scrollToTop(),
  scrollToRow: (index: number): void => viewport.scrollToRow(index),
} satisfies DataTableInstance<Row>;

defineExpose(exposed);

const fillerAfterKey = columnLayout.fillerAfterKey;
const lastColKey = columnLayout.lastColKey;
</script>

<template>
  <div
    ref="rootEl"
    class="pt-root mode-display"
    :class="{ 'has-summary': summary != null }"
    :style="{
      '--pt-sel-w': showSelCol ? `${SEL_COL_WIDTH}px` : undefined,
      '--pt-idx-w': showIdxCol ? `${idxColWidth}px` : undefined,
    }"
  >
    <div class="pt-body">
      <div class="pt-viewport">
        <div ref="wrapEl" class="pt-wrap">
          <table ref="tableEl" class="pt-table">
            <caption class="sr-only">
              {{
                caption
              }}
            </caption>
            <colgroup>
              <col v-if="showSelCol" class="pt-col-sel" />
              <col v-if="showIdxCol" class="pt-col-idx" />
              <template v-for="col in displayColumns" :key="col.key">
                <col
                  :ref="columnLayout.resize.setColEl(col.key as string)"
                  :style="{ width: cssWidthOf(col) }"
                />
                <col
                  v-if="col.key === fillerAfterKey"
                  :ref="columnLayout.setFillerColEl"
                  class="pt-col-filler"
                />
              </template>
            </colgroup>
            <thead>
              <tr>
                <th
                  v-if="showSelCol"
                  class="pt-lead pt-sel-head"
                  :class="{ 'is-pin-left-edge': sticky.selIsPinStartEdge.value }"
                  scope="col"
                >
                  <n-checkbox
                    :checked="controls.selectAllChecked.value"
                    :indeterminate="controls.selectAllIndeterminate.value"
                    @update:checked="controls.onSelectAllChange"
                  />
                </th>
                <th
                  v-if="showIdxCol"
                  class="pt-lead pt-idx"
                  :class="{ 'is-pin-left-edge': sticky.idxIsPinStartEdge.value }"
                  scope="col"
                >
                  <column-settings-panel
                    v-if="columnSettings"
                    :columns="panelColumns"
                    :hidden-keys="hiddenKeys"
                    :is-at-default="layout.isAtDefault.value"
                    :can-pin="columnLayout.canPinColumn"
                    :pin-enabled="true"
                    @toggle="onPanelToggle"
                    @layout="columnLayout.onPanelLayout"
                    @hidden="commitHidden"
                    @reset="columnLayout.onPanelReset"
                    @pin="columnLayout.onPanelPin"
                    @autosize="columnLayout.onPanelAutosize"
                    @autosize-all="columnLayout.resize.autosizeAll"
                  />
                  <template v-else> # </template>
                </th>
                <template v-for="col in displayColumns" :key="col.key">
                  <th
                    scope="col"
                    :class="[
                      alignClass(col.align),
                      {
                        'is-sortable': !!col.sorter,
                        'is-sorted': controls.sortDirOf(col) !== false,
                        'is-last': col.key === lastColKey,
                        'is-pin-left': engine.pinOf(col.key as string) === 'left',
                        'is-pin-right': engine.pinOf(col.key as string) === 'right',
                        'is-pin-left-edge': sticky.isPinEdge(col, 'left'),
                        'is-pin-right-edge': sticky.isPinEdge(col, 'right'),
                      },
                    ]"
                    :style="sticky.stickyStyle(col)"
                    @click="controls.toggleSort(col)"
                  >
                    <div class="pt-th-comp">
                      <span class="pt-th-label">{{ col.title }}</span>
                      <slot
                        v-if="$slots[`header-${col.key as string}`]"
                        :name="`header-${col.key as string}`"
                        :row="null as unknown as Row"
                        :index="-1"
                      />
                      <span
                        v-if="col.sorter"
                        class="pt-sort-ind"
                        :class="`is-${controls.sortDirOf(col) || 'none'}`"
                      >
                        <app-icon
                          :name="
                            controls.sortDirOf(col) === 'asc'
                              ? 'arrow-up'
                              : controls.sortDirOf(col) === 'desc'
                                ? 'arrow-down'
                                : 'chevrons-up-down'
                          "
                          class="text-12"
                        />
                      </span>
                    </div>
                    <button
                      v-if="columnLayout.hasHandle(col)"
                      type="button"
                      class="pt-resizer"
                      :class="{
                        'is-left': columnLayout.isEndPinned(col),
                        'is-last': !columnLayout.isEndPinned(col) && col.key === lastColKey,
                        'is-seam':
                          !columnLayout.isEndPinned(col) &&
                          columnLayout.nextColIsEndPinned(col),
                      }"
                      tabindex="-1"
                      @pointerdown="
                        columnLayout.resize.onResizeStart(
                          $event,
                          col,
                          columnLayout.isEndPinned(col),
                        )
                      "
                      @dblclick="columnLayout.resize.onHandleDblclick($event, col)"
                      @keydown="
                        columnLayout.resize.onHandleKeydown(
                          $event,
                          col,
                          columnLayout.isEndPinned(col),
                        )
                      "
                    />
                  </th>
                  <th v-if="col.key === fillerAfterKey" class="pt-filler" />
                </template>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="(row, index) in controls.viewRows.value"
                :key="controls.keyOf(row, index)"
                :class="[
                  {
                    'is-row-active': isActiveRow(controls.keyOf(row, index)),
                    'is-selected':
                      selectable && controls.selectedSet.value.has(controls.keyOf(row, index)),
                  },
                  rowClass?.(row),
                ]"
                @click="emit('rowClick', row, index)"
                @dblclick="emit('rowDblclick', row, index, rowDblclickKey($event))"
              >
                <td
                  v-if="showSelCol"
                  class="pt-lead pt-sel-cell"
                  :class="{ 'is-pin-left-edge': sticky.selIsPinStartEdge.value }"
                >
                  <n-checkbox
                    :checked="controls.selectedSet.value.has(controls.keyOf(row, index))"
                    @update:checked="() => controls.onRowToggle(row, index)"
                  />
                </td>
                <td
                  v-if="showIdxCol"
                  class="pt-lead pt-idx"
                  :class="{ 'is-pin-left-edge': sticky.idxIsPinStartEdge.value }"
                >
                  <span class="pt-idx-num">{{ index + 1 }}</span>
                </td>
                <template v-for="col in displayColumns" :key="col.key">
                  <td
                    :data-col="col.key as string"
                    class="pt-cell"
                    :class="[
                      alignClass(col.align),
                      {
                        'is-last': col.key === lastColKey,
                        'is-slot': col.slot != null && col.bleed !== true,
                        'is-pin-left': engine.pinOf(col.key as string) === 'left',
                        'is-pin-right': engine.pinOf(col.key as string) === 'right',
                        'is-pin-left-edge': sticky.isPinEdge(col, 'left'),
                        'is-pin-right-edge': sticky.isPinEdge(col, 'right'),
                      },
                    ]"
                    :style="sticky.stickyStyle(col)"
                  >
                    <div class="pt-cell-inner">
                      <slot
                        v-if="col.slot"
                        :name="col.slot as string"
                        :row="row"
                        :index="index"
                      />
                      <span
                        v-else
                        class="pt-text"
                        :class="{
                          'is-blank': !cellTextOf(row, col),
                          'is-weak': col.weakWhen?.(row) ?? false,
                        }"
                        :title="cellTextOf(row, col)"
                      >
                        {{ cellTextOf(row, col) }}
                      </span>
                    </div>
                  </td>
                  <td v-if="col.key === fillerAfterKey" class="pt-filler" />
                </template>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-if="!loading && controls.viewRows.value.length === 0" class="pt-empty">
          <app-icon name="inbox" class="text-30" />
          <span>{{ empty }}</span>
        </div>
        <div v-if="loading" class="pt-loading">
          <span class="pt-loading-spin" />
        </div>
      </div>
      <table-scrollbars ref="scrollbarsRef" :wrap-el="wrapEl" />
    </div>
    <table-summary-bar :label="summaryLabel" :segments="summary" :note="summaryNote" />
    <div v-if="controls.pagEnabled.value" class="pt-pager">
      <span class="pt-pager-total">共 {{ controls.rowCount.value }} 条</span>
      <n-pagination
        :page="controls.pageModel.value"
        :page-size="controls.pageSizeModel.value"
        :item-count="controls.rowCount.value"
        :show-size-picker="true"
        :page-sizes="PAGE_SIZE_OPTIONS"
        @update:page="onPageUpdate"
        @update:page-size="onPageSizeUpdate"
      />
    </div>
  </div>
</template>

<style scoped src="../shared/table.css"></style>
