<template>
  <div class="flex h-full">
    <sidebar-nav />
    <main class="min-w-0 flex-1 overflow-y-auto bg-canvas">
      <router-view />
    </main>
  </div>
</template>

<script setup lang="ts">
import { RouterView } from 'vue-router';
import SidebarNav from './SidebarNav.vue';

defineOptions({ name: 'AppLayout' });
</script>
