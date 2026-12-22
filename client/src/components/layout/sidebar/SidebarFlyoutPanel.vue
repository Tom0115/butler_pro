<template>
  <div class="sb-skin flex flex-col overflow-hidden rounded-overlay border border-(--sb-edge) bg-(--sb-flyout-face) shadow-overlay">
    <n-scrollbar :style="{ maxHeight: panelMaxHeight }">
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
    </n-scrollbar>
  </div>
</template>

<script setup lang="ts">
import type { NavActionId } from '@/app/nav/actions';
import type { NavBadgeCounts, NavEntryPanel } from '@/app/nav/types';
import { badgeCountOf } from '@/app/nav/selectors';
import type { NavRouteName } from '@/app/route-manifest';
import { scale } from '@/styles/tokens';
import SidebarPanelItem from './SidebarPanelItem.vue';
import SidebarPanelSection from './SidebarPanelSection.vue';

defineProps<{
  entry: NavEntryPanel;
  badgeCounts: NavBadgeCounts;
}>();

defineEmits<{
  navigate: [route: NavRouteName];
  'quick-add': [actionId: NavActionId];
}>();

const panelMaxHeight = computed(
  () => `calc(100vh - ${scale.layout.sidebarPanelMargin * 2 + 2}px)`,
);
</script>

<style scoped src="./sidebar.css"></style>
