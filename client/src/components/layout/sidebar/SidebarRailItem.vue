<template>
  <button
    type="button"
    :data-entry-key="entry.key"
    class="flex h-sidebar-item w-full shrink-0 cursor-pointer select-none items-center justify-center gap-2 rounded-container px-2 transition-colors"
    :class="highlighted ? 'bg-surface-selected text-primary-text' : 'text-strong hover:bg-surface-selected hover:text-primary-text'"
    @mouseenter="emit('preview', entry.key)"
    @mouseleave="emit('leave')"
    @focus="emit('preview', entry.key)"
    @click="emit('activate', entry)"
  >
    <app-icon
      :name="entry.icon"
      class="text-20"
    />
    <span class="text-14 font-medium">{{ entry.label }}</span>
  </button>
</template>

<script setup lang="ts">
import type { NavEntry } from '@/app/nav-types';
import AppIcon from '@/components/ui/app-icon/AppIcon.vue';

defineProps<{
  entry: NavEntry;
  highlighted: boolean;
}>();

const emit = defineEmits<{
  preview: [key: string];
  leave: [];
  activate: [entry: NavEntry];
}>();
</script>
