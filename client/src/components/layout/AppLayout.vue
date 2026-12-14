<template>
  <div class="flex h-screen overflow-hidden">
    <sidebar-nav />
    <main class="min-w-0 flex-1 overflow-auto">
      <router-view />
    </main>
  </div>
</template>

<script setup lang="ts">
defineOptions({ name: 'AppLayout' });
</script>
