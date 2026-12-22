<template>
  <div
    ref="rootEl"
    class="relative flex h-full shrink-0"
    @keydown.esc="closePreview"
    @focusout="onFocusOut"
  >
    <sidebar-rail
      :entries="NAV_ENTRIES"
      :highlight-key="hoverKey"
      @preview="openPreview"
      @leave="scheduleClose"
      @activate="onRailActivate"
    />
    <div
      v-if="panelEntry"
      ref="panelEl"
      class="absolute left-full z-(--bp-z-dropdown) ml-sidebar-panel-gap w-fit select-none"
      :style="{ top: `${panelTop}px` }"
      @mouseenter="onPanelEnter"
      @mouseleave="scheduleClose"
    >
      <sidebar-flyout-panel
        :key="panelEntry.key"
        :entry="panelEntry"
        :badge-counts="badgeCounts"
        @navigate="onNavigate"
        @quick-add="onQuickAdd"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { runNavAction, type NavActionId } from '@/app/nav/actions';
import { NAV_ENTRIES } from '@/app/nav/registry';
import type { NavEntry } from '@/app/nav/types';
import type { NavRouteName } from '@/app/route-manifest';
import { useNavActions } from '@/composables/nav/use-nav-actions';
import { useNavBadges } from '@/composables/nav/use-nav-badges';
import SidebarFlyoutPanel from './SidebarFlyoutPanel.vue';
import SidebarRail from './SidebarRail.vue';
import { useSidebarNav } from './use-sidebar-nav';

defineOptions({ name: 'SidebarNav' });

const router = useRouter();
const navActionHandlers = useNavActions();
const { badgeCounts } = useNavBadges();

const {
  rootEl,
  panelEl,
  hoverKey,
  panelEntry,
  panelTop,
  openPreview,
  onPanelEnter,
  scheduleClose,
  closePreview,
  onFocusOut,
} = useSidebarNav();

function onNavigate(routeKey: NavRouteName) {
  closePreview();
  void router.push({ name: routeKey });
}

function onQuickAdd(actionId: NavActionId) {
  closePreview();
  runNavAction(navActionHandlers, actionId);
}

function onRailActivate(entry: NavEntry) {
  if (entry.kind === 'direct') {
    onNavigate(entry.route);
    return;
  }
  if (entry.kind === 'leaf') {
    onNavigate(entry.page.route);
    return;
  }
  openPreview(entry.key);
}
</script>
