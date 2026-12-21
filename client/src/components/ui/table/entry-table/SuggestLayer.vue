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
import { autoUpdate, computePosition, flip, offset, shift, size } from '@floating-ui/dom';
import { NEmpty } from 'naive-ui';
import { highlightText, splitKeywords } from './highlight';
import { resolveSuggestHeight, resolveSuggestLayout } from './suggest-layout';
import type { EntryAlign, EntrySuggestColumn, EntrySuggestConfig } from './types';

defineOptions({ name: 'EntrySuggestLayer' });

const props = defineProps<{
  suggest: EntrySuggestConfig<unknown, never> | null;
  items: unknown[];
  highlight: number;
  keyword: string;
  loading: boolean;
  truncated: boolean;
  anchor: HTMLElement | null;
}>();

const emit = defineEmits<{
  hover: [index: number];
  pick: [index: number];
}>();

function alignClass(align?: EntryAlign): string | undefined {
  if (align === 'center') return 'ta-center';
  if (align === 'right') return 'ta-right';
  return undefined;
}

const rootEl = ref<HTMLElement | null>(null);
const tokens = computed(() => splitKeywords(props.keyword));
const columns = computed<EntrySuggestColumn[]>(() => props.suggest?.columns ?? []);
const viewportWidth = ref(typeof window === 'undefined' ? 1024 : window.innerWidth);
const anchorWidth = ref(0);
const availableHeight = ref(
  typeof window === 'undefined' ? 600 : Math.max(120, window.innerHeight - 16),
);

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
  }),
);

const heightLayout = computed(() => resolveSuggestHeight(layout.value, availableHeight.value));

const columnTotal = computed(() =>
  layout.value.columnWidths.reduce((sum, width) => sum + width, 0),
);

const tableStyle = computed<CSSProperties>(() =>
  layout.value.horizontalScroll
    ? { width: `${columnTotal.value}px` }
    : { width: '100%' },
);

function columnStyle(index: number): CSSProperties {
  const width = layout.value.columnWidths[index] ?? 0;
  if (layout.value.horizontalScroll) return { width: `${width}px` };
  const total = columnTotal.value;
  return { width: `${total > 0 ? (width / total) * 100 : 0}%` };
}

const rootStyle = computed<CSSProperties>(() => {
  const current = layout.value;
  const height = heightLayout.value;
  const style: Record<string, string> = {
    width: `${current.width}px`,
    maxWidth: `${current.width}px`,
    maxHeight: `${height.panelMaxHeight}px`,
    '--pt-sg-body-max-h': `${height.contentMaxHeight}px`,
    '--pt-sg-th-h': `${current.headerHeight}px`,
    '--pt-sg-row-h': `${current.rowHeight}px`,
    '--pt-sg-stack-h': `${current.stackedRowHeight}px`,
    '--pt-sg-empty-h': `${current.emptyHeight}px`,
    '--pt-sg-footer-h': `${current.footerHeight}px`,
    '--pt-sg-body-pad-y': `${current.bodyPaddingY / 2}px`,
    '--pt-sg-line-h': '21px',
  };
  return style as CSSProperties;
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

async function reposition(): Promise<void> {
  const floating = rootEl.value;
  const anchor = props.anchor;
  if (!floating || !anchor) return;
  const seq = ++positionSeq;
  const { x, y } = await computePosition(anchor, floating, {
    strategy: 'fixed',
    placement: 'bottom-start',
    middleware: [
      offset(6),
      flip({ padding: 8 }),
      shift({ padding: 8 }),
      size({
        padding: 8,
        apply({ availableHeight: available }) {
          const next = Math.max(0, Math.floor(available));
          if (next !== availableHeight.value) availableHeight.value = next;
        },
      }),
    ],
  });
  if (seq !== positionSeq) return;
  Object.assign(floating.style, {
    left: `${Math.round(x)}px`,
    top: `${Math.round(y)}px`,
  });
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
}

function onWindowResize(): void {
  syncMeasurements();
}

watch(
  () => [props.anchor, rootEl.value] as const,
  async () => {
    syncMeasurements();
    await nextTick();
    if (rootEl.value && props.anchor) startFollow();
    else stopFollow();
  },
  { immediate: true, flush: 'post' },
);

watch(
  layout,
  () => {
    void nextTick(() => void reposition());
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

watch(
  () => props.highlight,
  () => {
    void nextTick(() =>
      rootEl.value
        ?.querySelector('.is-highlight')
        ?.scrollIntoView({ block: 'nearest' }),
    );
  },
);

onMounted(() => {
  window.addEventListener('resize', onWindowResize);
});

onBeforeUnmount(() => {
  stopFollow();
  window.removeEventListener('resize', onWindowResize);
});
</script>

<template>
  <Teleport to="body">
    <div
      ref="rootEl"
      class="pt-suggest"
      :class="{ 'is-table': layout.variant === 'table' }"
      :style="rootStyle"
      @mousedown.prevent
    >
      <div
        class="pt-suggest-body"
        :class="{
          'has-padding': layout.variant === 'list',
          'has-hscroll': layout.horizontalScroll,
        }"
      >
        <template v-if="layout.variant === 'table' && suggest?.columns">
          <table
            class="pt-suggest-table"
            :style="tableStyle"
          >
            <colgroup>
              <col
                v-for="(column, index) in suggest.columns"
                :key="column.key"
                :style="columnStyle(index)"
              >
            </colgroup>
            <thead>
              <tr>
                <th
                  v-for="column in suggest.columns"
                  :key="column.key"
                  :class="alignClass(column.align)"
                  scope="col"
                  :title="column.title"
                >
                  {{ column.title }}
                </th>
              </tr>
            </thead>
            <tbody>
              <template v-if="layout.contentKind === 'loading'">
                <tr
                  v-for="row in layout.skeletonRows"
                  :key="`skel-${row}`"
                  class="is-skel"
                >
                  <td
                    v-for="column in suggest.columns"
                    :key="column.key"
                    :class="alignClass(column.align)"
                  >
                    <span
                      class="pt-sg-skel"
                      :style="{ width: skelBarWidth(column, row) }"
                    />
                  </td>
                </tr>
              </template>
              <tr v-else-if="layout.contentKind === 'empty'">
                <td
                  class="pt-suggest-empty-cell"
                  :colspan="suggest.columns.length"
                >
                  <div class="pt-suggest-empty">
                    <n-empty
                      size="small"
                      :description="suggest.emptyText ?? '无匹配'"
                    >
                      <template #extra>
                        <span class="pt-suggest-empty-extra">回车跳下一格</span>
                      </template>
                    </n-empty>
                  </div>
                </td>
              </tr>
              <template v-else>
                <tr
                  v-for="(item, index) in items"
                  :key="suggest.itemKey ? suggest.itemKey(item) : index"
                  :class="{ 'is-highlight': index === highlight }"
                  @mouseenter="emit('hover', index)"
                  @click="emit('pick', index)"
                >
                  <td
                    v-for="column in suggest.columns"
                    :key="column.key"
                    :class="[alignClass(column.align), { 'is-stacked': !!column.secondary }]"
                    :title="sgCellTitle(column, item)"
                  >
                    <suggest-item-view
                      :item="item"
                      :column="column"
                    />
                  </td>
                </tr>
              </template>
            </tbody>
          </table>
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
              :key="suggest?.itemKey ? suggest.itemKey(item) : index"
              class="pt-suggest-item"
              :class="{ 'is-highlight': index === highlight }"
              @mouseenter="emit('hover', index)"
              @click="emit('pick', index)"
            >
              <suggest-item-view :item="item" />
            </div>
          </template>
        </template>
      </div>
      <div
        v-if="layout.footerVisible"
        class="pt-suggest-footer"
      >
        已显示前 {{ items.length }} 条，继续输入缩小范围
      </div>
    </div>
  </Teleport>
</template>

<style scoped src="./suggest-layer.css"></style>
