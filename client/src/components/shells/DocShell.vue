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
          class="py-[16px]"
        >
          <slot name="header" />
        </div>

        <slot />

        <div v-if="$slots.footer">
          <slot name="footer" />
        </div>
      </div>
    </n-scrollbar>
    <!-- rounded-b-inner-xl 同 FormShell footer：白底直角会盖掉 main 卡的底角，自持内径圆弧 -->
    <div
      v-if="$slots.actions"
      class="flex flex-none items-center gap-[12px] rounded-b-inner-xl border-t border-line-weak bg-surface px-[20px] py-[12px]"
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

