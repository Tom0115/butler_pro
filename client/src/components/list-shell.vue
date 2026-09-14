<script setup lang="ts">
/**
 * 列表页内容区壳（2026-09-13 结构对齐智慧记 5 段式）：
 * 白底直角贴满 tab 栏下方；可选插槽分行走
 * #stat（汇总指标条）→ #filter（筛选行）→ #toolbar（工具行，左主操作右次要）→
 * 默认插槽（表格区，AgTable 自带分页）。
 * 未使用分行的老页面自动落在整体内边距模式，行为不变。
 */
import { computed, useSlots } from 'vue';

const slots = useSlots();
const hasRows = computed(() => !!(slots.stat || slots.filter || slots.toolbar));
</script>

<template>
  <div class="flex-1 min-h-0 bg-white flex flex-col overflow-hidden">
    <div
      v-if="$slots.stat"
      class="flex-none border-b border-[#EFEFF5]"
    >
      <slot name="stat" />
    </div>

    <div
      v-if="$slots.filter"
      class="flex-none px-[14px] py-[10px]"
      :class="{ 'border-b border-[#EFEFF5]': $slots.toolbar }"
    >
      <slot name="filter" />
    </div>

    <div
      v-if="$slots.toolbar"
      class="flex-none flex items-center justify-between flex-wrap gap-[12px] px-[14px] py-[18px]"
    >
      <div class="flex items-center gap-[12px] min-w-0">
        <slot name="toolbar" />
      </div>
      <div class="flex items-center gap-[12px]">
        <slot name="toolbar-right" />
      </div>
    </div>

    <div
      class="flex min-h-0 flex-1 flex-col"
      :class="hasRows ? 'px-[14px]' : 'px-[14px] py-[12px]'"
    >
      <slot />
    </div>
  </div>
</template>
