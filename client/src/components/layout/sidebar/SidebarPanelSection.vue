<template>
  <div class="flex w-sidebar-panel-column flex-col gap-2">
    <n-text
      depth="3"
      tag="p"
      class="border-b border-b-(--sb-edge) px-2 pt-0.5 pb-1.5 text-14"
    >
      {{ section.title }}
    </n-text>
    <div class="flex flex-col gap-1">
      <sidebar-panel-item
        v-for="page in section.pages"
        :key="page.route"
        :page="page"
        :badge-count="badgeCountOf(page, badgeCounts)"
        @navigate="$emit('navigate', $event)"
        @quick-add="$emit('quick-add', $event)"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import type { NavActionId } from '@/app/nav/actions';
import type { NavBadgeCounts, NavSection } from '@/app/nav/types';
import { badgeCountOf } from '@/app/nav/selectors';
import type { NavRouteName } from '@/app/route-manifest';
import SidebarPanelItem from './SidebarPanelItem.vue';

defineProps<{
  section: NavSection;
  badgeCounts: NavBadgeCounts;
}>();

defineEmits<{
  navigate: [route: NavRouteName];
  'quick-add': [actionId: NavActionId];
}>();
</script>
