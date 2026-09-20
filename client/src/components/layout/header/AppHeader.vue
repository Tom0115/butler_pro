<template>
  <header class="flex h-[64px] flex-none items-center justify-between bg-[#e7eef6] px-[20px]">
    <div class="flex select-none items-center gap-[10px]">
      <span
        class="flex h-[36px] w-[36px] items-center justify-center rounded-[10px] bg-[#1677ff] text-[15px] font-bold text-white"
      >
        BP
      </span>
      <span class="text-[17px] font-semibold tracking-[0.5px] text-black/88">
        进销存管理系统
      </span>
    </div>
    <user-dropdown />
  </header>
</template>

<script setup lang="ts">
import UserDropdown from './UserDropdown.vue';
defineOptions({ name: 'AppHeader' });
</script>

<style scoped></style>
