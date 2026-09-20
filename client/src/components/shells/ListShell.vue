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

    <n-flex
      v-if="$slots.toolbar || $slots['toolbar-right']"
      justify="space-between"
      class="px-[14px] py-[18px]"
    >
      <n-flex>
        <slot name="toolbar" />
      </n-flex>
      <n-flex>
        <slot name="toolbar-right" />
      </n-flex>
    </n-flex>

    <n-flex vertical class="flex-1" :class="hasRows ? 'px-[14px]' : 'px-[14px] py-[12px]'">
      <slot />
    </n-flex>
  </div>
</template>
