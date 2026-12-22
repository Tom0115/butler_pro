<template>
  <header class="flex h-header shrink-0 items-center border-b border-line-hairline bg-plane-card px-4">
    <div class="ml-auto">
      <user-menu />
    </div>
  </header>
</template>

<script setup lang="ts">
import UserMenu from '@/components/layout/user-menu/UserMenu.vue';

defineOptions({ name: 'AppHeader' });
</script>
