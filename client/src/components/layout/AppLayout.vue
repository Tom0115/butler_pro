<template>
  <div class="flex h-screen overflow-hidden">
    <sidebar-nav />
    <main class="flex min-w-0 flex-1 flex-col">
      <app-header />
      <app-tab-bar />
      <div class="min-h-0 flex-1">
        <router-view v-slot="{ Component }">
          <keep-alive :include="tabbar.cachedNames">
            <component
              :is="Component"
              :key="renderKey"
            />
          </keep-alive>
        </router-view>
      </div>
    </main>
  </div>
</template>

<script setup lang="ts">
import SidebarNav from '@/components/layout/sidebar/SidebarNav.vue';
import { useTabbarStore } from '@/stores/tabbar';

defineOptions({ name: 'AppLayout' });

const route = useRoute();
const tabbar = useTabbarStore();

const renderKey = computed(
  () => `${route.meta.tabKey ?? route.fullPath}:${tabbar.refreshTickFor(route.fullPath)}`,
);
</script>
