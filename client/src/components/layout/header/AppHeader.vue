<template>
  <n-flex
    justify="space-between"
    align="center"
    class="h-[64px] flex-none border-b border-zinc-200 bg-white px-[16px]"
  >
    <!-- 品牌已入驻侧栏头（BP 徽标）；顶栏留系统名作上下文锚点，左缘与工作区卡片对齐（16px） -->
    <span class="select-none px-[6px] text-[15px] font-medium tracking-[0.3px] text-zinc-900">
      进销存管理系统
    </span>
    <user-dropdown />
  </n-flex>
</template>

<script setup lang="ts">
import UserDropdown from './UserDropdown.vue';
defineOptions({ name: 'AppHeader' });
</script>

<style scoped></style>
