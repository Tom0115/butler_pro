<script setup lang="ts">
import { computed, h, nextTick, onBeforeUnmount, ref, watch, type FunctionalComponent } from 'vue';
import { autoUpdate, computePosition, flip, offset, shift, size } from '@floating-ui/dom';
import AppIcon from '@/components/ui/app-icon/AppIcon.vue';
import { alignClass, cssWidth } from './cell';
import { highlightText, splitKeywords } from './highlight';
import type { SuggestColumn, SuggestConfig } from '../core/column';

defineOptions({ name: 'TableSuggestLayer' });

const SG_ROW_H = 34;
const SG_STACKED_ROW_H = 52;
const SG_TH_H = 34;
const SG_HINT_H = 102;
const SUGGEST_LAYER_ID = 'pt-suggest-layer';

const props = defineProps<{
  suggest: SuggestConfig<unknown, never> | null;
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

const rootEl = ref<HTMLElement | null>(null);
const posStyle = ref<Record<string, string>>({});

const tokens = computed(() => splitKeywords(props.keyword));

let stopAutoUpdate: (() => void) | null = null;

async function reposition(): Promise<void> {
  const floating = rootEl.value;
  const anchor = props.anchor;
  if (!floating || !anchor) return;
  const cfgMinWidth = props.suggest?.width ?? 360;
  const { x, y } = await computePosition(anchor, floating, {
    strategy: 'fixed',
    placement: 'bottom-start',
    middleware: [
      offset(4),
      flip({ padding: 8 }),
      shift({ padding: 8 }),
      size({
        apply({ availableHeight, rects }) {
          const width = Math.max(Math.round(rects.reference.width), cfgMinWidth);
          Object.assign(floating.style, {
            maxWidth: `${width}px`,
            maxHeight: `${Math.max(120, Math.round(availableHeight - 4))}px`,
          });
        },
        padding: 8,
      }),
    ],
  });
  Object.assign(floating.style, { left: `${Math.round(x)}px`, top: `${Math.round(y)}px` });
  posStyle.value = {};
}

function startFollow(): void {
  const floating = rootEl.value;
  const anchor = props.anchor;
  if (!floating || !anchor) return;
  void reposition();
  stopAutoUpdate?.();
  stopAutoUpdate = autoUpdate(anchor, floating, () => void reposition(), { animationFrame: true });
}

function stopFollow(): void {
  stopAutoUpdate?.();
  stopAutoUpdate = null;
}

watch(
  () => [props.anchor, rootEl.value] as const,
  () => {
    if (rootEl.value && props.anchor) startFollow();
    else stopFollow();
  },
  { immediate: true, flush: 'post' },
);

watch(
  () => props.items.length,
  () => void nextTick(() => void reposition()),
);

const SuggestItemView: FunctionalComponent<{
  item: unknown;
  column?: SuggestColumn;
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

function sgCellTitle(col: SuggestColumn, item: unknown): string | undefined {
  if (col.render) return undefined;
  const main = String((item as Record<string, unknown>)[col.key] ?? '');
  const sub = col.secondary?.(item) ?? '';
  const text = sub ? `${main}\n${sub}` : main;
  return text || undefined;
}

function skelBarWidth(col: SuggestColumn, row: number): string {
  if (col.width) return '72%';
  return row === 1 ? '86%' : '58%';
}

watch(
  () => props.highlight,
  () => {
    void nextTick(() => rootEl.value?.querySelector('.is-highlight')?.scrollIntoView({ block: 'nearest' }));
  },
);

onBeforeUnmount(() => {
  stopFollow();
});
</script>

<template>
  <Teleport to="body">
    <div
      :id="SUGGEST_LAYER_ID"
      ref="rootEl"
      class="pt-suggest"
      :class="{ 'has-thead': !!suggest?.columns }"
      :style="{ '--pt-sg-th-h': `${SG_TH_H}px`, '--pt-sg-row-h': `${SG_ROW_H}px`, '--pt-sg-stack-h': `${SG_STACKED_ROW_H}px`, '--pt-sg-hint-h': `${SG_HINT_H}px` }"
      role="listbox"
      @mousedown.prevent
    >
      <div
        v-if="!loading && !items.length"
        class="pt-suggest-hint"
      >
        <app-icon
          name="inbox"
          class="text-16"
        />
        <span class="hint-main">{{ suggest?.emptyText ?? '无匹配' }}</span>
        <span class="hint-sub">回车跳下一格</span>
      </div>
      <table
        v-else-if="suggest?.columns"
        class="pt-suggest-table"
      >
        <colgroup>
          <col
            v-for="c in suggest.columns"
            :key="c.key"
            :style="{ width: cssWidth(c.width) }"
          >
        </colgroup>
        <thead>
          <tr>
            <th
              v-for="c in suggest.columns"
              :key="c.key"
              :class="alignClass(c.align)"
              scope="col"
            >
              {{ c.title }}
            </th>
          </tr>
        </thead>
        <tbody>
          <template v-if="loading && !items.length">
            <tr
              v-for="i in 2"
              :key="`skel-${i}`"
              class="is-skel"
              aria-hidden="true"
            >
              <td
                v-for="c in suggest.columns"
                :key="c.key"
                :class="alignClass(c.align)"
              >
                <span
                  class="pt-sg-skel"
                  :style="{ width: skelBarWidth(c, i) }"
                />
              </td>
            </tr>
          </template>
          <tr
            v-for="(item, i) in items"
            :id="`pt-suggest-opt-${i}`"
            :key="suggest.itemKey ? suggest.itemKey(item) : i"
            :class="{ 'is-highlight': i === highlight }"
            role="option"
            :aria-selected="i === highlight"
            @mouseenter="emit('hover', i)"
            @click="emit('pick', i)"
          >
            <td
              v-for="c in suggest.columns"
              :key="c.key"
              :class="[alignClass(c.align), { 'is-stacked': !!c.secondary }]"
              :title="sgCellTitle(c, item)"
            >
              <suggest-item-view
                :item="item"
                :column="c"
              />
            </td>
          </tr>
        </tbody>
      </table>
      <template v-else>
        <template v-if="loading && !items.length">
          <div
            v-for="i in 2"
            :key="`skel-${i}`"
            class="pt-suggest-item is-skel"
            aria-hidden="true"
          >
            <span
              class="pt-sg-skel"
              :style="{ width: i === 1 ? '62%' : '44%' }"
            />
          </div>
        </template>
        <div
          v-for="(item, i) in items"
          :id="`pt-suggest-opt-${i}`"
          :key="suggest?.itemKey ? suggest.itemKey(item) : i"
          class="pt-suggest-item"
          :class="{ 'is-highlight': i === highlight }"
          role="option"
          :aria-selected="i === highlight"
          @mouseenter="emit('hover', i)"
          @click="emit('pick', i)"
        >
          <suggest-item-view :item="item" />
        </div>
      </template>
      <div
        v-if="truncated"
        class="pt-suggest-cap"
        aria-hidden="true"
      >
        已显示前 {{ items.length }} 条，继续输入缩小范围
      </div>
    </div>
  </Teleport>
</template>

<style scoped src="./suggest-layer.css"></style>
