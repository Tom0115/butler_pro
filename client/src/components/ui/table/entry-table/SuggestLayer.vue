<script setup lang="ts">
import { computed, h, nextTick, onBeforeUnmount, ref, watch, type FunctionalComponent } from 'vue';
import { autoUpdate, computePosition, flip, offset, shift, size } from '@floating-ui/dom';
import AppIcon from '@/components/ui/app-icon/AppIcon.vue';
import { highlightText, splitKeywords } from './highlight';
import type {
  EntryAlign,
  EntrySuggestColumn,
  EntrySuggestConfig,
} from './types';

defineOptions({ name: 'EntrySuggestLayer' });

const SG_ROW_H = 34;
const SG_STACKED_ROW_H = 52;
const SG_TH_H = 34;
const SG_HINT_H = 102;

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

function cssWidth(width?: number | string): string | undefined {
  if (typeof width === 'number') return `${width}px`;
  return width || undefined;
}

const rootEl = ref<HTMLElement | null>(null);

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

onBeforeUnmount(() => {
  stopFollow();
});
</script>

<template>
  <Teleport to="body">
    <div
      ref="rootEl"
      class="pt-suggest"
      :class="{ 'has-thead': !!suggest?.columns }"
      :style="{
        '--pt-sg-th-h': `${SG_TH_H}px`,
        '--pt-sg-row-h': `${SG_ROW_H}px`,
        '--pt-sg-stack-h': `${SG_STACKED_ROW_H}px`,
        '--pt-sg-hint-h': `${SG_HINT_H}px`,
      }"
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
            v-for="column in suggest.columns"
            :key="column.key"
            :style="{ width: cssWidth(column.width) }"
          >
        </colgroup>
        <thead>
          <tr>
            <th
              v-for="column in suggest.columns"
              :key="column.key"
              :class="alignClass(column.align)"
              scope="col"
            >
              {{ column.title }}
            </th>
          </tr>
        </thead>
        <tbody>
          <template v-if="loading && !items.length">
            <tr
              v-for="row in 2"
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
        </tbody>
      </table>
      <template v-else>
        <template v-if="loading && !items.length">
          <div
            v-for="row in 2"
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
      <div
        v-if="truncated"
        class="pt-suggest-cap"
      >
        已显示前 {{ items.length }} 条，继续输入缩小范围
      </div>
    </div>
  </Teleport>
</template>

<style scoped src="./suggest-layer.css"></style>
