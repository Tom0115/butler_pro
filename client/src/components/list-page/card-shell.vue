<script setup lang="ts">
/**
 * 列表页内容区壳（2026-09-12 样式对齐智慧记式布局）：
 * 白底直角贴满 tab 栏下方（无外边距、无圆角），内部留 16/12 内边距。
 * 页面自己的标题/工具栏/表格/弹窗全部放默认插槽，本组件不关心内容。
 */
</script>

<template>
  <div class="flex-1 min-h-0 bg-white">
    <div class="flex h-full min-h-0 flex-col gap-[8px] px-[16px] py-[12px]">
      <slot />
    </div>
  </div>
</template>
