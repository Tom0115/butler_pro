<script setup lang="ts" generic="Line extends object">
import { computed, nextTick, ref, watch, watchEffect } from 'vue';
import AppIcon from '@/components/ui/app-icon/AppIcon.vue';
import { createColumnLayoutState } from '../core/state';
import { alignClass } from './cell';
import { createCellView } from './cell-view';
import { useActiveCell } from './use-active-cell';
import { useCellEditing } from './use-cell-editing';
import { useSuggest } from './use-suggest';
import SuggestLayer from './SuggestLayer.vue';
import ColumnSettingsPanel from '../shared/ColumnSettingsPanel.vue';
import TableScrollbars from '../shared/TableScrollbars.vue';
import TableSummaryBar from '../shared/TableSummaryBar.vue';
import { useColumnLayout } from '../shared/use-column-layout';
import type { PanelColumn, PanelLayout } from '../shared/col-settings-types';
import { useStickyShadow } from '../shared/use-sticky-shadow';
import { useTableViewport } from '../shared/use-table-viewport';
import type { EntryColumn } from '../core/column';
import type { TableCellError, TableSummarySegment } from '../core/types';
import type { EntryTableInstance } from './instance';

defineOptions({ name: 'EntryTable' });

const IDX_ENTRY_WIDTH = 56;

const props = withDefaults(
  defineProps<{
    data: Line[];
    columns: EntryColumn<Line>[];
    caption?: string;
    persistenceKey?: string;
    columnSettings?: boolean;
    fixedRows?: boolean;
    cellErrors?: TableCellError[];
    summary?: TableSummarySegment[];
    summaryLabel?: string;
    summaryNote?: string;
  }>(),
  {
    caption: '明细',
    persistenceKey: undefined,
    columnSettings: true,
    fixedRows: false,
    cellErrors: undefined,
    summary: undefined,
    summaryLabel: '合计',
    summaryNote: undefined,
  },
);

const emit = defineEmits<{
  activeCellChange: [cell: { row: number; key: string } | null];
  cellChange: [info: { row: Line; index: number; key: string; value: unknown }];
  insertRow: [index: number];
  deleteRow: [index: number];
  copyRowAbove: [index: number];
  columnWidthChange: [change: { key: string; width: number | null }];
  columnVisibilityChange: [hiddenKeys: string[]];
  columnOrderChange: [keys: string[]];
}>();

defineSlots<{
  [name: string]: (props: { row: Line; index: number }) => unknown;
}>();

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

const columnByKey = computed(
  () => new Map(props.columns.map((col) => [col.key as string, col])),
);

const displayColumns = computed(() =>
  layout.renderKeys.value
    .map((key) => columnByKey.value.get(key))
    .filter((col): col is EntryColumn<Line> => col != null),
);

function cssWidthOf(col: EntryColumn<Line>): string | undefined {
  const override = layout.widths.value[col.key as string];
  if (override != null) return `${override}px`;
  if (typeof col.width === 'string') return col.width || undefined;
  if (typeof col.width === 'number') return `${col.width}px`;
  return undefined;
}

function widthPxOf(col: EntryColumn<Line>): number | null {
  const css = cssWidthOf(col);
  if (css?.endsWith('px')) return Number.parseFloat(css);
  return null;
}

const idxColWidth = computed(() => {
  const digits = String(Math.max(1, props.data.length)).length;
  const needed = 8 * 2 + digits * idxDigitWidth();
  return Math.max(IDX_ENTRY_WIDTH, Math.ceil(needed / 4) * 4);
});

const leadWidthPx = computed(() => idxColWidth.value);

const cell = useActiveCell<Line>({
  rows: () => props.data,
  columns: () => displayColumns.value,
  canInsertRows: () => !props.fixedRows,
  emit: {
    activeCellChange: (c) => emit('activeCellChange', c),
    insertRow: (index) => {
      emit('insertRow', index);
      void nextTick(() => {
        wrapEl.value
          ?.querySelectorAll('.pt-table tbody tr')
          [index]?.scrollIntoView({ block: 'nearest' });
      });
    },
    deleteRow: (index) => emit('deleteRow', index),
  },
});

const activeColKey = computed(() => cell.activeCell.value?.key ?? null);

const suggest = useSuggest<Line>({
  columns: () => displayColumns.value,
  activeCell: cell.activeCell,
  activeInputEl: cell.activeInputEl,
  navColumnsOf: cell.navColumnsOf,
  setActive: cell.setActive,
  moveNext: cell.moveNext,
  movePrev: cell.movePrev,
});

watchEffect(() => {
  const a = cell.activeCell.value;
  if (a && !displayColumns.value.some((c) => c.key === a.key)) cell.clearActive();
});

const cellView = createCellView<Line>({
  isLockedCell: (row, col) => cell.isLockedCell(row, col),
});

const editing = useCellEditing<Line>({
  data: () => props.data,
  visibleColumns: () => displayColumns.value,
  fixedRows: props.fixedRows === true,
  cellErrors: () => props.cellErrors,
  cell: {
    activeCell: cell.activeCell,
    activate: cell.activate,
    clearActive: cell.clearActive,
    moveNext: cell.moveNext,
    movePrev: cell.movePrev,
    moveVertical: cell.moveVertical,
    moveAdjacent: cell.moveAdjacent,
  },
  suggest: {
    sgOpen: suggest.sgOpen,
    onCellInput: suggest.onCellInput,
    onCellClick: suggest.onCellClick,
    onSuggestKeydown: suggest.onSuggestKeydown,
    isSuggestEditing: suggest.isSuggestEditing,
    closeSuggest: suggest.closeSuggest,
  },
  emitCellChange: (info) => emit('cellChange', info),
  emitCopyRowAbove: (index) => emit('copyRowAbove', index),
});

const panelColumns = computed<PanelColumn[]>(() =>
  layout.orderedKeys.value
    .map((key) => columnByKey.value.get(key))
    .filter((col): col is EntryColumn<Line> => col != null)
    .map((col) => ({
      col: {
        key: col.key as string,
        title: col.title,
        hideable: col.hideable,
        movable: col.movable,
      },
      pinned: false,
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
  pinOf: (_key: string): 'left' | 'right' | null => null,
  widthOf: cssWidthOf,
  commitWidths: (entries: Record<string, number>) => {
    for (const [key, width] of Object.entries(entries)) {
      layout.setWidth(key, width);
      emit('columnWidthChange', { key, width });
    }
  },
  resetWidth: (key: string) => layout.setWidth(key, null),
  setBaselineWidths: (entries: Record<string, number>) => {
    baselines.value = { ...baselines.value, ...entries };
  },
  panelColumns,
  setPin: () => {},
  applyPanelLayout,
  resetColumns: () => layout.reset(),
};

const columnLayout = useColumnLayout<Line, EntryColumn<Line>>({
  columns: displayColumns,
  engine,
  data: () => props.data,
  cellText: () => (row, col) => cellView.cellText(row, col),
  tableEl,
  wrapEl,
  leadWidthPx,
  showSelCol: false,
  showIdxCol: true,
  isEntry: true,
  autoBaseline: false,
  onLayoutChange: () => () => {
    sticky.refreshEdges();
    scrollbarsRef.value?.refresh();
  },
});

const sticky = useStickyShadow({
  columns: displayColumns,
  pinOf: engine.pinOf,
  widthPxOf: (key) => widthPxOf(columnByKey.value.get(key) as EntryColumn<Line>),
  relayout: columnLayout.resize.relayout,
  rootEl,
  wrapEl,
  tableEl,
  showSelCol: false,
  showIdxCol: true,
});

const viewport = useTableViewport({
  wrapEl,
  refresh: () => {
    sticky.refreshEdges();
    scrollbarsRef.value?.refresh();
  },
});

watch(
  () => props.data.length,
  () => viewport.refreshAfterLayout(),
  { flush: 'post' },
);

function isActiveRow(row: Line): boolean {
  return cell.isActiveRow(row);
}

function alignOf(align?: 'left' | 'center' | 'right'): string | undefined {
  return alignClass(align);
}

const fillerAfterKey = columnLayout.fillerAfterKey;
const lastColKey = columnLayout.lastColKey;

const exposed = {
  focusCell: (row: number, key: string): void => {
    cell.setActive(row, key);
  },
} satisfies EntryTableInstance;

defineExpose(exposed);
</script>

<template>
  <div
    ref="rootEl"
    class="pt-root mode-entry"
    :class="{ 'is-fixed-rows': fixedRows, 'has-summary': summary != null }"
    :style="{ '--pt-idx-w': `${idxColWidth}px` }"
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
              <col class="pt-col-idx" />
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
                <th class="pt-lead pt-idx" :class="{ 'is-pin-left-edge': true }" scope="col">
                  <column-settings-panel
                    v-if="columnSettings"
                    :columns="panelColumns"
                    :hidden-keys="hiddenKeys"
                    :is-at-default="layout.isAtDefault.value"
                    :can-pin="columnLayout.canPinColumn"
                    :pin-enabled="false"
                    @toggle="onPanelToggle"
                    @layout="columnLayout.onPanelLayout"
                    @hidden="commitHidden"
                    @reset="columnLayout.onPanelReset"
                    @autosize="columnLayout.onPanelAutosize"
                    @autosize-all="columnLayout.resize.autosizeAll"
                  />
                </th>
                <template v-for="col in displayColumns" :key="col.key">
                  <th
                    scope="col"
                    :class="[
                      alignOf(col.align),
                      {
                        'is-col-active': activeColKey === col.key,
                        'is-last': col.key === lastColKey,
                      },
                    ]"
                  >
                    <div class="pt-th-comp">
                      <span class="pt-th-label">{{ col.title }}</span>
                      <slot
                        v-if="$slots[`header-${col.key as string}`]"
                        :name="`header-${col.key as string}`"
                        :row="null as unknown as Line"
                        :index="-1"
                      />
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
                v-for="(row, index) in data"
                :key="index"
                :class="{ 'is-row-active': isActiveRow(row) }"
              >
                <td class="pt-lead pt-idx" :class="{ 'is-pin-left-edge': true }">
                  <span class="pt-idx-num">{{ index + 1 }}</span>
                  <span v-if="!fixedRows" class="pt-row-ops">
                    <button
                      type="button"
                      class="pt-row-op is-add"
                      tabindex="-1"
                      title="在下方插入一行"
                      @click="cell.requestInsert(index + 1)"
                    >
                      <app-icon name="plus" class="text-12" />
                    </button>
                    <button
                      type="button"
                      class="pt-row-op is-del"
                      tabindex="-1"
                      title="删除本行"
                      @click="cell.requestDelete(index)"
                    >
                      <app-icon name="minus" class="text-12" />
                    </button>
                  </span>
                </td>
                <template v-for="col in displayColumns" :key="col.key">
                  <td
                    class="pt-cell"
                    :class="[
                      alignOf(col.align),
                      {
                        'is-active': cell.isActive(row, col.key as string),
                        'is-static': col.editable === false || !!col.slot,
                        'is-locked': cell.isLockedCell(row, col),
                        'is-error':
                          editing.cellErrorOf(index, col.key as string) !== undefined,
                        'is-last': col.key === lastColKey,
                        'is-slot': col.slot != null && col.bleed !== true,
                      },
                    ]"
                    @click="editing.onCellClick(row, index, col)"
                  >
                    <div class="pt-cell-inner">
                      <slot
                        v-if="col.slot"
                        :name="col.slot as string"
                        :row="row"
                        :index="index"
                      />
                      <input
                        v-else-if="cell.isActive(row, col.key as string)"
                        :ref="(el) => cell.setActiveInputEl(el, index, col.key as string)"
                        v-model="cellView.editValue(row, col).value"
                        class="pt-input"
                        :placeholder="col.placeholder ?? col.emptyDefault"
                        :inputmode="col.inputMode === 'decimal' ? 'decimal' : col.inputMode"
                        autocomplete="off"
                        @input="editing.onCellInput($event, row, index, col)"
                        @keydown="editing.onCellKeydown($event, index, col)"
                        @keydown.esc="editing.onCellKeydownEscape"
                        @blur="editing.onCellBlur($event, index, col)"
                      />
                      <span
                        v-else
                        class="pt-text"
                        :class="{
                          'is-blank': !cellView.cellText(row, col),
                          'is-weak': col.weakWhen?.(row) ?? false,
                          'is-zero-warn':
                            cellView.isZeroValue(row, col) ||
                            cellView.warnBelowText(row, col) != null,
                        }"
                        :data-placeholder="col.placeholder ?? col.emptyDefault"
                        :title="
                          editing.cellErrorOf(index, col.key as string) ??
                          cellView.warnBelowText(row, col) ??
                          cellView.displayTitle(row, col)
                        "
                      >
                        {{ cellView.cellText(row, col) }}
                      </span>
                    </div>
                  </td>
                  <td v-if="col.key === fillerAfterKey" class="pt-filler" />
                </template>
              </tr>
            </tbody>
          </table>
          <suggest-layer
            v-if="suggest.sgOpen.value && suggest.activeSuggest.value"
            :suggest="suggest.activeSuggest.value as never"
            :items="suggest.sgItems.value"
            :highlight="suggest.sgHighlight.value"
            :keyword="suggest.sgKeyword.value"
            :loading="suggest.sgLoading.value"
            :truncated="suggest.sgTruncated.value"
            :anchor="cell.activeInputEl.value"
            @hover="suggest.sgHighlight.value = $event"
            @pick="suggest.pickSuggest"
          />
        </div>
      </div>
      <table-scrollbars ref="scrollbarsRef" :wrap-el="wrapEl" />
    </div>
    <table-summary-bar :label="summaryLabel" :segments="summary" :note="summaryNote" />
  </div>
</template>

<style scoped src="../shared/table.css"></style>
