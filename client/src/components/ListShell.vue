<script setup lang="ts">
defineOptions({ name: 'ListShell' });
const slots = useSlots();
const hasRows = computed(() => !!(slots.stat || slots.filter || slots.toolbar));
</script>

<template>
  <div class="flex-1 min-h-0 bg-white flex flex-col overflow-hidden">
    <div v-if="$slots.stat" class="flex-none border-b border-[#EFEFF5]">
      <slot name="stat" />
    </div>

    <div
      v-if="$slots.filter"
      class="flex-none px-[14px] py-[12px]"
      :class="{ 'border-b border-[#EFEFF5]': $slots.toolbar || $slots['toolbar-right'] }"
    >
      <slot name="filter" />
    </div>

    <div
      v-if="$slots.toolbar || $slots['toolbar-right']"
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
