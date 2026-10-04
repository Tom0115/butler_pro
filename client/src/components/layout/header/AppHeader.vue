<template>
  <n-flex
    justify="space-between"
    align="center"
    class="h-[64px] flex-none bg-[#e7eef6] px-[20px]"
  >
    <n-flex
      align="center"
      class="select-none gap-[10px]"
    >
      <n-flex
        justify="center"
        align="center"
        class=" h-[36px] w-[36px] rounded-[10px] bg-[#1677ff] text-[15px] font-bold text-white"
      >
        BP
      </n-flex>
      <span class="text-[17px] font-semibold tracking-[0.5px] text-black/88">
        进销存管理系统
      </span>
    </n-flex>
    <user-dropdown />
  </n-flex>
</template>

<script setup lang="ts">
import UserDropdown from './UserDropdown.vue';
defineOptions({ name: 'AppHeader' });
</script>

<style scoped></style>
