<template>
  <div class="flex h-full min-h-0 w-full flex-col">
    <n-scrollbar
      class="min-h-0 flex-1"
      style="overflow: visible"
      :vertical-rail-style="railStyle"
    >
      <div :class="contentClass">
        <div
          v-if="$slots.header"
          class="py-[18px]"
        >
          <slot name="header" />
        </div>

        <slot />

        <div v-if="$slots.footer">
          <slot name="footer" />
        </div>
      </div>
    </n-scrollbar>
    <div
      v-if="$slots.actions"
      class="flex flex-none items-center gap-[12px] border-t border-[#f0f0f0] bg-white px-[20px] py-[12px]"
      :class="{ 'justify-center': actionsAlign === 'center', 'justify-start': actionsAlign === 'start', 'justify-end': actionsAlign === 'end' }"
    >
      <slot name="actions" />
    </div>
  </div>
</template>

<script setup lang="ts">
defineOptions({ name: 'DocShell' });

const props = withDefaults(
  defineProps<{
    /** 内容区内边距等类 */
    contentClass?: string;
    railInset?: number;
    /** 底部操作栏对齐：居中（开单页保存组）/ 起始 / 结束（单据详情页操作组） */
    actionsAlign?: 'center' | 'start' | 'end';
  }>(),
  { contentClass: 'px-[20px] pb-[20px]', railInset: 0, actionsAlign: 'center' },
);

const railStyle = computed(() =>
  props.railInset ? { right: `${props.railInset}px` } : undefined,
);
</script>

<style scoped></style>
