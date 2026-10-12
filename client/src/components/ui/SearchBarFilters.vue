<script setup lang="ts">
import { computed } from 'vue';

defineOptions({ name: 'UiSearchBarFilters' });

/**
 * SearchBar 配对组件（展开区容器，2026-10-11 组件化定稿）：渲染 v-show 容器与标准布局，
 * 条件控件经默认插槽由页面供给；展开态由页面显式传入（与 SearchBar 的 `v-model:open`
 * 同源页面状态）——兄弟组件无法 provide/inject 传态（注入只沿祖先链向下），显式受控
 * 是成对组件的正确姿势。
 * 布局两档：row = 条件并排单行（默认）/ col = 纵向堆叠（销售 field-row 分组场景）。
 * 容器 DOM = SearchBar 的兄弟节点（筛选容器块级文档流，全宽推挤表格零定位）——
 * 不收进 SearchBar 内部：组件盒宽随所处 flex 项收窄，会困于搜索框窄盒（2026-10-06
 * 复现过的否决理由），配对组件方案正是为绕开它而结构归组件、落位归文档流。
 */
const props = defineProps<{
  /** 展开态（与 SearchBar 的 v-model:open 绑定同一页面状态） */
  open: boolean;
  /** 布局档位：row = 条件并排单行 / col = 纵向堆叠 */
  layout?: 'row' | 'col';
}>();

const isOpen = computed(() => props.open);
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
