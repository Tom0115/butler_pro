<script setup lang="ts">
import { NScrollbar } from 'naive-ui';
defineOptions({ name: 'FormShell' });

/**
 * 表单型页面公共布局：内容区滚动（NScrollbar）+ 可选固定底栏（#footer 插槽）。
 * 滚动边界保留在页面内部（页签保活时滚动位置随 DOM 保留），main 布局不做全局滚动。
 */
withDefaults(
  defineProps<{
    /** 内容区内边距等类 */
    contentClass?: string;
  }>(),
  { contentClass: 'px-[60px] py-[30px]' },
);
</script>

<template>
  <div class="flex h-full min-h-0 w-full flex-col">
    <n-scrollbar class="flex-1">
      <div :class="contentClass">
        <slot />
      </div>
    </n-scrollbar>
    <div
      v-if="$slots.footer"
      class="flex flex-none items-center justify-center gap-[12px] border-t border-[#f0f0f0] bg-white px-[20px] py-[12px]"
    >
      <slot name="footer" />
    </div>
  </div>
</template>
