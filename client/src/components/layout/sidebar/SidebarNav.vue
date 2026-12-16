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
      @preview="onRailPreview"
      @focus-preview="openPreviewImmediate"
      @leave="scheduleClose"
      @activate="onRailActivate"
    />
    <div
      v-if="panelEntry"
      ref="panelEl"
      class="fly-panel absolute left-full z-(--bp-z-dropdown) ml-sidebar-panel-gap w-fit select-none"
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
import { message } from '@/api/toast';
import { runNavAction, type NavActionHandlers, type NavActionId } from '@/app/nav-actions';
import { NAV_ENTRIES } from '@/app/nav-registry';
import type { NavEntry } from '@/app/nav-types';
import { BRAND_EDIT_ROUTE, type RouteKey } from '@/app/route-defs';
import { useNavBadges } from '@/composables/use-nav-badges';
import SidebarFlyoutPanel from './SidebarFlyoutPanel.vue';
import SidebarRail from './SidebarRail.vue';
import { useSidebarNav } from './use-sidebar-nav';

defineOptions({ name: 'SidebarNav' });

const router = useRouter();

const navActionHandlers: NavActionHandlers = {
  'product-create': () => message.info('新增商品功能接入中'),
  'brand-create': () => {
    void router.push(BRAND_EDIT_ROUTE.path);
  },
  'customer-create': () => message.info('新增客户功能接入中'),
  'sale-create': () => {
    void router.push({ name: 'SaleNew' });
  },
  'user-create': () => message.info('新增用户功能接入中'),
};

const { badgeCounts } = useNavBadges();

const {
  rootEl,
  panelEl,
  hoverKey,
  panelEntry,
  panelTop,
  onRailPreview,
  openPreviewImmediate,
  onPanelEnter,
  scheduleClose,
  closePreview,
  onFocusOut,
} = useSidebarNav();

function onNavigate(routeKey: RouteKey) {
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
  if (entry.kind === 'leaf' && entry.page.kind === 'live') {
    onNavigate(entry.page.route);
    return;
  }
  openPreviewImmediate(entry.key);
}
</script>

<style scoped>
.fly-panel {
  transition: top var(--bp-fast) var(--bp-ease-standard);
}

@media (prefers-reduced-motion: reduce) {
  .fly-panel {
    transition: none;
  }
}
</style>
