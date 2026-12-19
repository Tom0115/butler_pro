<template>
  <aside class="sb-skin flex w-sidebar shrink-0 flex-col border-r border-r-(--sb-edge) bg-(--sb-rail-face)">
    <div class="flex h-sidebar-brand shrink-0 items-center justify-center">
      <div class="flex size-10 items-center justify-center rounded-container bg-primary text-(--bp-icon-inverse)">
        <app-icon
          name="sparkles"
          class="text-24"
        />
      </div>
    </div>
    <nav class="min-h-0 flex-1">
      <n-scrollbar class="h-full">
        <div class="flex flex-col gap-sidebar-item-gap px-2 py-2">
          <sidebar-rail-item
            v-for="entry in entries"
            :key="entry.key"
            :entry="entry"
            :highlighted="entry.key === highlightKey"
            @preview="$emit('preview', $event)"
            @leave="$emit('leave')"
            @activate="$emit('activate', $event)"
          />
        </div>
      </n-scrollbar>
    </nav>
  </aside>
</template>

<script setup lang="ts">
import type { NavEntry } from '@/app/nav/types';
import AppIcon from '@/components/ui/app-icon/AppIcon.vue';
import SidebarRailItem from './SidebarRailItem.vue';

defineProps<{
  entries: readonly NavEntry[];
  highlightKey: string | null;
}>();

defineEmits<{
  preview: [key: string];
  leave: [];
  activate: [entry: NavEntry];
}>();
</script>

<style scoped src="./sidebar.css"></style>
