<script setup lang="ts">
import {
  computed,
  h,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
  type CSSProperties,
  type FunctionalComponent,
} from 'vue';
import { autoUpdate, computePosition, offset, shift } from '@floating-ui/dom';
import { NButton, NCheckbox, NEmpty } from 'naive-ui';
import DataTable from '../data-table/DataTable.vue';
import type { DataTableColumn } from '../data-table/types';
import { highlightText, splitKeywords } from './highlight';
import {
  buildSuggestTableColumns,
  resolveSuggestItemKey,
  resolveSuggestPersistenceKey,
} from './suggest-columns';
import { resolveSuggestStripLane, suggestConfig } from './suggest-config';
import { resolveSuggestHeight, resolveSuggestLayout } from './suggest-layout';
import { resolveSuggestPlacement } from './suggest-placement';
import { resolveSuggestTableScrollTop } from './suggest-scroll';
import type { EntrySuggestColumn, EntrySuggestConfig, EntrySuggestSelectionMode } from './types';

defineOptions({ name: 'EntrySuggestLayer' });

const props = defineProps<{
  suggest: EntrySuggestConfig<unknown, never> | null;
  items: unknown[];
  highlight: number;
  keyword: string;
  loading: boolean;
  truncated: boolean;
  scrollRequest: number;
  selectedKeys?: readonly string[];
  anchor: HTMLElement | null;
  open: boolean;
  mode: EntrySuggestSelectionMode;
}>();

const emit = defineEmits<{
  hover: [index: number];
  pick: [index: number];
  'update:selectedKeys': [keys: string[]];
  'update:mode': [mode: EntrySuggestSelectionMode];
  toggleRow: [key: string];
  confirm: [];
}>();

interface SuggestRow {
  key: string;
  item: unknown;
  skeleton: boolean;
}

const rootEl = ref<HTMLElement | null>(null);
const tokens = computed(() => splitKeywords(props.keyword));
const columns = computed<EntrySuggestColumn[]>(() => props.suggest?.columns ?? []);
const modeSwitchable = computed(() => props.suggest?.selectionMode === 'both');
const isMultiple = computed(() => props.mode === 'multiple');
const selectedKeys = computed<readonly string[]>(() => props.selectedKeys ?? []);
const viewportWidth = ref(typeof window === 'undefined' ? 1024 : window.innerWidth);
const anchorWidth = ref(0);
const availableHeight = ref(600);
const positioned = ref(false);

const layout = computed(() =>
  resolveSuggestLayout({
    columns: columns.value,
    configWidth: props.suggest?.width,
    anchorWidth: anchorWidth.value,
    viewportWidth: viewportWidth.value,
    itemCount: props.items.length,
    loading: props.loading,
    truncated: props.truncated,
    stacked: columns.value.some((column) => column.secondary != null),
    selectionMode: props.mode,
    modeSwitchable: modeSwitchable.value,
  }),
);

const hasHorizontalOverflow = ref(false);
const stripLane = resolveSuggestStripLane(suggestConfig.table);
const stripReserve = computed(() =>
  layout.value.variant === 'table' && hasHorizontalOverflow.value ? stripLane : 0,
);

const heightLayout = computed(() =>
  resolveSuggestHeight(
    layout.value,
    availableHeight.value,
    suggestConfig,
    stripReserve.value,
  ),
);

const columnPlan = computed(() => buildSuggestTableColumns(columns.value));
const slotColumns = computed(() => columnPlan.value.slotColumns);
const tableColumns = computed<DataTableColumn<SuggestRow>[]>(() => columnPlan.value.columns);
const tablePersistenceKey = computed(() =>
  resolveSuggestPersistenceKey(columns.value, props.suggest?.persistenceKey),
);

const rows = computed<SuggestRow[]>(() => {
  const current = layout.value;
  if (current.contentKind === 'loading') {
    return Array.from({ length: current.skeletonRows }, (_, index) => ({
      key: `__sg_skel_${index}`,
      item: null,
      skeleton: true,
    }));
  }
  if (current.contentKind === 'empty') return [];
  return props.items.map((item, index) => ({
    key: resolveSuggestItemKey(props.suggest?.itemKey, item, index),
    item,
    skeleton: false,
  }));
});

const activeRowKey = computed<string | null>(() => {
  if (layout.value.contentKind !== 'items') return null;
  const row = rows.value[props.highlight];
  return row ? row.key : null;
});

function rowClassOf(row: SuggestRow): string | undefined {
  return row.skeleton ? 'is-skel' : undefined;
}

let pointerMoved = true;

function onPointerMove(): void {
  pointerMoved = true;
}

function onHoverRow(index: number): void {
  if (!pointerMoved) return;
  emit('hover', index);
}

function onRowHover(row: SuggestRow, index: number): void {
  if (row.skeleton) return;
  onHoverRow(index);
}

function onRowClick(row: SuggestRow, index: number): void {
  if (row.skeleton) return;
  if (isMultiple.value) {
    emit('toggleRow', row.key);
    return;
  }
  emit('pick', index);
}

function itemKeyAt(item: unknown, index: number): string {
  return resolveSuggestItemKey(props.suggest?.itemKey, item, index);
}

function onListRowClick(index: number): void {
  const item = props.items[index];
  if (item === undefined) return;
  if (isMultiple.value) {
    emit('toggleRow', itemKeyAt(item, index));
    return;
  }
  emit('pick', index);
}

function onModeChange(checked: boolean): void {
  if (!modeSwitchable.value) return;
  emit('update:mode', checked ? 'multiple' : 'single');
}

function onSelectedKeysUpdate(keys: string[]): void {
  emit('update:selectedKeys', keys);
}

function onHorizontalOverflowChange(overflow: boolean): void {
  if (hasHorizontalOverflow.value === overflow) return;
  hasHorizontalOverflow.value = overflow;
}

const rootStyle = computed<CSSProperties>(() => {
  const current = layout.value;
  const height = heightLayout.value;
  const style: Record<string, string> = {
    width: `${current.width}px`,
    maxWidth: `${current.width}px`,
    maxHeight: `${height.panelMaxHeight}px`,
    '--pt-sg-footer-h': `${current.footerHeight}px`,
    '--pt-sg-pad-x': `${current.cellPaddingX}px`,
    '--pt-sg-line-h': '21px',
  };
  if (current.variant === 'list') {
    style['--pt-sg-body-max-h'] = `${height.contentMaxHeight}px`;
    style['--pt-sg-row-h'] = `${current.rowHeight}px`;
    style['--pt-sg-body-pad-y'] = `${current.bodyPaddingY / 2}px`;
    style['--pt-sg-empty-h'] = `${current.emptyHeight}px`;
  }
  return style as CSSProperties;
});

const multiFooterText = computed(() => {
  const base = `已选 ${selectedKeys.value.length} 项 · Ctrl+Space 勾选 · Enter 确认 · Esc 取消`;
  return props.truncated ? `${base} · 仅显示前 ${props.items.length} 条` : base;
});

const singleFooterText = computed(() => {
  if (props.truncated) return `已显示前 ${props.items.length} 条，继续输入缩小范围`;
  if (modeSwitchable.value) return '单选模式 · 点击或 Enter 选择 · Esc 取消';
  return `已显示前 ${props.items.length} 条，继续输入缩小范围`;
});

const SUGGEST_OFFSET = 6;
const SUGGEST_PADDING = 8;

const layoutGeometryKey = computed(() => {
  const current = layout.value;
  return [
    current.variant,
    current.width,
    current.contentKind,
    current.headerHeight,
    current.rowHeight,
    current.visibleRows,
    current.skeletonRows,
    current.emptyHeight,
    current.cellPaddingX,
    current.bodyPaddingY,
    current.footerVisible,
    current.footerHeight,
    current.scrollContentHeight,
    current.nominalPanelHeight,
    stripReserve.value,
  ].join(':');
});

let stopAutoUpdate: (() => void) | null = null;
let positionSeq = 0;

function syncMeasurements(): void {
  if (typeof window !== 'undefined') {
    viewportWidth.value = window.innerWidth;
  }
  const anchor = props.anchor;
  anchorWidth.value = anchor ? Math.round(anchor.getBoundingClientRect().width) : 0;
}

function preferredPlacementHeight(): number {
  const current = layout.value;
  const { panel, table, list } = suggestConfig;
  if (current.variant === 'table') {
    const rows = Math.min(table.preferredRows, table.maxVisibleRows);
    const footer = isMultiple.value ? table.footerHeight : 0;
    return (
      panel.border +
      current.headerHeight +
      rows * current.rowHeight +
      footer +
      resolveSuggestStripLane(table)
    );
  }
  const rows = Math.min(list.preferredRows, list.maxVisibleRows);
  return panel.border + current.bodyPaddingY + rows * current.rowHeight;
}

async function reposition(): Promise<void> {
  if (!props.open) return;
  const floating = rootEl.value;
  const anchor = props.anchor;
  if (!floating || !anchor) return;
  const rect = anchor.getBoundingClientRect();
  const viewportHeight = typeof window === 'undefined' ? 600 : window.innerHeight;
  const decision = resolveSuggestPlacement({
    anchorTop: rect.top,
    anchorBottom: rect.bottom,
    viewportHeight,
    preferredHeight: preferredPlacementHeight(),
    offset: SUGGEST_OFFSET,
    padding: SUGGEST_PADDING,
  });
  if (decision.space !== availableHeight.value) availableHeight.value = decision.space;
  await nextTick();
  const seq = ++positionSeq;
  const { x, y } = await computePosition(anchor, floating, {
    strategy: 'fixed',
    placement: decision.placement,
    middleware: [offset(SUGGEST_OFFSET), shift({ padding: SUGGEST_PADDING })],
  });
  if (seq !== positionSeq) return;
  const left = `${Math.round(x)}px`;
  const top = `${Math.round(y)}px`;
  if (floating.style.left !== left) floating.style.left = left;
  if (floating.style.top !== top) floating.style.top = top;
  positioned.value = true;
}

function startFollow(): void {
  const floating = rootEl.value;
  const anchor = props.anchor;
  if (!floating || !anchor) return;
  void reposition();
  stopAutoUpdate?.();
  stopAutoUpdate = autoUpdate(anchor, floating, () => void reposition(), {
    animationFrame: true,
  });
}

function stopFollow(): void {
  stopAutoUpdate?.();
  stopAutoUpdate = null;
  positionSeq += 1;
}

function onWindowResize(): void {
  syncMeasurements();
  if (props.open) void reposition();
}

watch(
  () => [props.open, props.anchor, rootEl.value] as const,
  async ([open, anchor, root]) => {
    positioned.value = false;
    positionSeq += 1;
    if (!open || !anchor || !root) {
      stopFollow();
      return;
    }
    syncMeasurements();
    await nextTick();
    if (props.open && rootEl.value && props.anchor) startFollow();
    else stopFollow();
  },
  { immediate: true, flush: 'post' },
);

watch(
  layoutGeometryKey,
  () => {
    if (props.open) void reposition();
  },
  { flush: 'post' },
);

const SuggestItemView: FunctionalComponent<{
  item: unknown;
  column?: EntrySuggestColumn;
}> = (p) => {
  if (p.column) {
    if (p.column.render) return p.column.render(p.item);
    const main = String((p.item as Record<string, unknown>)[p.column.key] ?? '');
    const sub = p.column.secondary?.(p.item) ?? '';
    if (!sub) return highlightText(main, tokens.value);
    return h('span', { class: 'sg-stack' }, [
      h('span', { class: 'sg-main' }, highlightText(main, tokens.value)),
      h('span', { class: 'sg-sub' }, highlightText(sub, tokens.value)),
    ]);
  }
  return props.suggest?.render ? props.suggest.render(p.item) : String(p.item);
};
SuggestItemView.props = ['item', 'column'];

function sgCellTitle(column: EntrySuggestColumn, item: unknown): string | undefined {
  if (column.render) return undefined;
  const main = String((item as Record<string, unknown>)[column.key] ?? '');
  const sub = column.secondary?.(item) ?? '';
  const text = sub ? `${main}\n${sub}` : main;
  return text || undefined;
}

function skelBarWidth(column: EntrySuggestColumn, row: number): string {
  if (column.width) return '72%';
  return row === 1 ? '86%' : '58%';
}

function scrollToRequested(): void {
  const root = rootEl.value;
  if (!root) return;
  if (layout.value.variant === 'table') {
    const wrap = root.querySelector<HTMLElement>('.pt-suggest-body.is-table-body .pt-wrap');
    if (!wrap) return;
    const target = resolveSuggestTableScrollTop({
      activeIndex: props.highlight,
      rowHeight: layout.value.rowHeight,
      headerHeight: layout.value.headerHeight,
      clientHeight: wrap.clientHeight,
      scrollTop: wrap.scrollTop,
    });
    if (target !== null) wrap.scrollTop = target;
    return;
  }
  const active = root.querySelector<HTMLElement>('.is-highlight');
  if (active) {
    active.scrollIntoView({ block: 'nearest' });
    return;
  }
  const body = root.querySelector<HTMLElement>('.pt-suggest-body');
  if (body) body.scrollTop = 0;
}

watch(
  () => props.scrollRequest,
  () => {
    pointerMoved = false;
    void nextTick(scrollToRequested);
  },
  { flush: 'post' },
);

onMounted(() => {
  window.addEventListener('resize', onWindowResize);
  window.addEventListener('pointermove', onPointerMove, { passive: true, capture: true });
});

onBeforeUnmount(() => {
  stopFollow();
  window.removeEventListener('resize', onWindowResize);
  window.removeEventListener('pointermove', onPointerMove, { capture: true });
});
</script>

<template>
  <Teleport to="body">
    <div
      ref="rootEl"
      class="pt-suggest"
      :class="{ 'is-table': layout.variant === 'table', 'is-hidden': !open || !positioned }"
      :style="rootStyle"
      @mousedown.prevent
    >
      <div
        class="pt-suggest-body"
        :class="{
          'has-padding': layout.variant === 'list',
          'is-table-body': layout.variant === 'table',
        }"
        :style="layout.variant === 'table' ? { height: `${heightLayout.bodyHeight}px` } : undefined"
      >
        <template v-if="layout.variant === 'table'">
          <data-table
            :data="rows"
            :columns="tableColumns"
            row-key="key"
            caption="搜索候选"
            height="fill"
            :row-height="layout.rowHeight"
            :header-height="layout.headerHeight"
            :cell-padding-x="layout.cellPaddingX"
            :scrollbar-mode="suggestConfig.table.scrollbarMode"
            :scrollbar-size="suggestConfig.table.scrollbarSize"
            :scrollbar-gutter="suggestConfig.table.scrollbarGutter"
            :scrollbar-radius="suggestConfig.table.scrollbarRadius"
            :persistence-key="tablePersistenceKey"
            :column-settings="false"
            :show-index="false"
            :selectable="isMultiple"
            :selected-keys="isMultiple ? selectedKeys : []"
            :active-row-key="activeRowKey"
            :row-class="rowClassOf"
            @row-hover="onRowHover"
            @row-click="onRowClick"
            @update:selected-keys="onSelectedKeysUpdate"
            @horizontal-overflow-change="onHorizontalOverflowChange"
          >
            <template
              v-for="entry in slotColumns"
              :key="entry.column.key"
              #[entry.slot]="{ row, index }"
            >
              <span
                v-if="row.skeleton"
                class="pt-sg-skel"
                :style="{ width: skelBarWidth(entry.column, index + 1) }"
              />
              <span
                v-else
                class="sg-cell"
                :title="sgCellTitle(entry.column, row.item)"
              >
                <suggest-item-view
                  :item="row.item"
                  :column="entry.column"
                />
              </span>
            </template>
            <template #empty>
              <div class="pt-suggest-empty">
                <n-empty
                  size="small"
                  :description="suggest?.emptyText ?? '无匹配'"
                >
                  <template #extra>
                    <span class="pt-suggest-empty-extra">回车跳下一格</span>
                  </template>
                </n-empty>
              </div>
            </template>
          </data-table>
        </template>
        <template v-else>
          <template v-if="layout.contentKind === 'loading'">
            <div
              v-for="row in layout.skeletonRows"
              :key="`skel-${row}`"
              class="pt-suggest-item is-skel"
            >
              <span
                class="pt-sg-skel"
                :style="{ width: row === 1 ? '62%' : '44%' }"
              />
            </div>
          </template>
          <div
            v-else-if="layout.contentKind === 'empty'"
            class="pt-suggest-empty"
          >
            <n-empty
              size="small"
              :description="suggest?.emptyText ?? '无匹配'"
            >
              <template #extra>
                <span class="pt-suggest-empty-extra">回车跳下一格</span>
              </template>
            </n-empty>
          </div>
          <template v-else>
            <div
              v-for="(item, index) in items"
              :key="itemKeyAt(item, index)"
              class="pt-suggest-item"
              :class="{ 'is-highlight': index === highlight, 'is-multi': isMultiple }"
              @mouseenter="onHoverRow(index)"
              @click="onListRowClick(index)"
            >
              <n-checkbox
                v-if="isMultiple"
                :checked="selectedKeys.includes(itemKeyAt(item, index))"
                @update:checked="emit('toggleRow', itemKeyAt(item, index))"
                @click.stop
              />
              <span class="pt-suggest-item-body">
                <suggest-item-view :item="item" />
              </span>
            </div>
          </template>
        </template>
      </div>
      <div
        v-if="layout.footerVisible"
        class="pt-suggest-footer"
        :class="{ 'is-multiple': isMultiple }"
      >
        <div class="pt-suggest-footer-left">
          <n-checkbox
            v-if="modeSwitchable"
            size="small"
            :checked="isMultiple"
            @update:checked="onModeChange"
          >
            多选
          </n-checkbox>
          <span class="pt-suggest-footer-text">
            {{ isMultiple ? multiFooterText : singleFooterText }}
          </span>
        </div>
        <n-button
          v-if="isMultiple"
          size="tiny"
          type="primary"
          :disabled="loading || selectedKeys.length === 0"
          @click="emit('confirm')"
        >
          确认 ({{ selectedKeys.length }})
        </n-button>
      </div>
    </div>
  </Teleport>
</template>

<style scoped src="./suggest-layer.css"></style>
