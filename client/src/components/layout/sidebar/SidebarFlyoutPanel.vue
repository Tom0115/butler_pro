<template>
  <div class="panel-in flex flex-col overflow-hidden rounded-overlay border border-divider bg-surface-elevated shadow-overlay">
    <template v-if="entry.kind === 'leaf'">
      <div class="flex px-sidebar-panel-pad-x py-sidebar-panel-pad-y">
        <div class="flex w-sidebar-panel-column flex-col">
          <sidebar-panel-item
            :page="entry.page"
            :badge-count="badgeCountOf(entry.page, badgeCounts)"
            @navigate="$emit('navigate', $event)"
            @quick-add="$emit('quick-add', $event)"
          />
        </div>
      </div>
    </template>
    <template v-else>
      <div class="flex gap-4 px-sidebar-panel-pad-x py-sidebar-panel-pad-y">
        <sidebar-panel-section
          v-for="section in entry.sections"
          :key="section.key"
          :section="section"
          :badge-counts="badgeCounts"
          @navigate="$emit('navigate', $event)"
          @quick-add="$emit('quick-add', $event)"
        />
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import type { NavActionId } from '@/app/nav-actions';
import type { NavBadgeCounts, NavEntryPanel } from '@/app/nav-types';
import { badgeCountOf } from '@/app/nav-selectors';
import type { RouteKey } from '@/app/route-defs';
import SidebarPanelItem from './SidebarPanelItem.vue';
import SidebarPanelSection from './SidebarPanelSection.vue';

defineProps<{
  entry: NavEntryPanel;
  badgeCounts: NavBadgeCounts;
}>();

defineEmits<{
  navigate: [route: RouteKey];
  'quick-add': [actionId: NavActionId];
}>();
</script>

<style scoped>
.panel-in {
  animation: panel-in var(--bp-fast) var(--bp-ease-standard);
}

@keyframes panel-in {
  from {
    opacity: 0;
    transform: translateX(-4px);
  }
}

@media (prefers-reduced-motion: reduce) {
  .panel-in {
    animation: none;
  }
}
</style>
