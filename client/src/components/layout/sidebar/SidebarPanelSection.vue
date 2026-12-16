<template>
  <div class="flex w-sidebar-panel-column flex-col gap-2">
    <p
      class="border-b border-divider px-2 pt-0.5 pb-1.5 text-14 text-secondary"
    >
      {{ section.title }}
    </p>
    <div class="flex flex-col gap-1">
      <sidebar-panel-item
        v-for="page in section.pages"
        :key="pageKeyOf(page)"
        :page="page"
        :badge-count="badgeCountOf(page, badgeCounts)"
        @navigate="$emit('navigate', $event)"
        @quick-add="$emit('quick-add', $event)"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import type { NavActionId } from '@/app/nav-actions';
import type { NavBadgeCounts, NavSection } from '@/app/nav-types';
import { badgeCountOf, pageKeyOf } from '@/app/nav-selectors';
import type { RouteKey } from '@/app/route-defs';
import SidebarPanelItem from './SidebarPanelItem.vue';

defineProps<{
  section: NavSection;
  badgeCounts: NavBadgeCounts;
}>();

defineEmits<{
  navigate: [route: RouteKey];
  'quick-add': [actionId: NavActionId];
}>();
</script>
