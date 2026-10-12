<script setup lang="ts">
import { computed, inject } from 'vue';
import { SEARCH_BAR_OPEN_KEY } from './search-bar-context';

defineOptions({ name: 'UiSearchBarFilters' });

/**
 * SearchBar 配对组件（展开区容器，2026-10-11 组件化定稿）：渲染 v-show 容器与标准布局，
 * 条件控件经默认插槽由页面供给；展开态 inject 自配对的 SearchBar（零 props 零失联，
 * 找不到配对时开发态告警并恒显示兜底——坏配对立刻可见而非静默吞内容）。
 * 布局两档：row = 条件并排单行（默认）/ col = 纵向堆叠（销售 field-row 分组场景）。
 * 容器 DOM = SearchBar 的兄弟节点（筛选容器块级文档流，全宽推挤表格零定位）——
 * 不收进 SearchBar 内部：组件盒宽随所处 flex 项收窄，会困于搜索框窄盒（2026-10-06
 * 复现过的否决理由），配对组件方案正是为绕开它而结构归组件、落位归文档流。
 */
const props = withDefaults(
  defineProps<{
    /** 布局档位：row = 条件并排单行 / col = 纵向堆叠 */
    layout?: 'row' | 'col';
  }>(),
  { layout: 'row' },
);

const open = inject(SEARCH_BAR_OPEN_KEY, null);
if (!open && import.meta.env.DEV) {
  console.warn('[SearchBarFilters] 未找到配对的 SearchBar（展开态缺失），容器恒显示');
}

const isOpen = computed(() => open?.value ?? true);
const layoutClass = computed(() =>
  props.layout === 'col'
    ? 'mt-3 flex flex-col gap-3'
    : 'mt-3 flex flex-wrap items-center gap-x-8 gap-y-2.5',
);
</script>

<template>
  <div
    v-show="isOpen"
    :class="layoutClass"
    :aria-hidden="!isOpen"
  >
    <slot />
  </div>
</template>
