<template>
  <div class="flex h-tabbar flex-none items-center gap-1 border-b border-divider bg-surface px-2">
    <div
      class="strip-shell relative min-w-0 flex-1"
      :class="{
        'strip-shell--scroll-shadow': scrollTimelineSupported && overflowed,
        'strip-shell--more-start': !scrollTimelineSupported && moreStart,
        'strip-shell--more-end': !scrollTimelineSupported && moreEnd,
      }"
    >
      <div
        v-if="overflowed"
        class="shadow-anchor pointer-events-none absolute inset-y-0 left-0 z-10 shadow-edge"
        data-anchor="start"
      />
      <div
        ref="stripRef"
        class="strip relative flex w-full select-none items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        @wheel.prevent="onWheel"
      >
        <div
          v-for="tab in store.tabs"
          :key="tab.fullPath"
          v-bind="tabElementAttrs(tab, store.isTabActive(tab))"
          class="flex h-7 flex-none cursor-pointer select-none items-center gap-1 rounded-chip px-3 text-14 transition-colors"
          :class="
            store.isTabActive(tab)
              ? 'bg-primary-bg text-primary-text'
              : 'text-secondary hover:bg-surface-hover hover:text-strong'
          "
          @click="!store.isTabActive(tab) && router.push(tab.fullPath)"
          @contextmenu.prevent="openContextMenu($event, tab)"
        >
          <app-icon
            v-if="tab.affix"
            name="home"
            class="text-14"
          />
          <span class="max-w-40 truncate">{{ tabTitleOf(tab) }}</span>
          <app-icon-button
            v-if="isClosable(tab)"
            as="span"
            name="x"
            label="关闭页签"
            size="xs"
            tone="muted"
            :class="TAB_CLOSE_CLASS"
            @click.stop="closeAndNavigate(tab)"
          />
        </div>
      </div>
      <div
        v-if="overflowed"
        class="shadow-anchor pointer-events-none absolute inset-y-0 right-0 z-10 shadow-edge"
        data-anchor="end"
      />
    </div>
    <span class="h-4 w-px flex-none bg-divider" />
    <app-icon-button
      name="refresh"
      label="刷新当前页签"
      :disabled="refreshingCurrent"
      class="flex-none"
      @click="refreshCurrent"
    />
    <n-dropdown
      trigger="manual"
      placement="bottom-start"
      :show="menu.show"
      :x="menu.x"
      :y="menu.y"
      :options="menuOptions"
      @select="onMenuSelect"
      @clickoutside="closeMenu"
      @update:show="onUpdateShow"
    />
  </div>
</template>

<script setup lang="ts">
import { useTabbarStore, isClosable, tabIdentityOf, tabTitleOf, type TabRecord } from '@/stores/tabbar';
import { useTabbarCommands } from '@/composables/tabbar/use-tabbar-commands';
import {
  TAB_ACTIVE_SELECTOR,
  TAB_CLOSE_CLASS,
  TABBAR_SHADOW_MARGIN_VAR,
  tabElementAttrs,
} from './tabbar-dom';
import { useTabbarContextMenu } from './use-tabbar-context-menu';
import { useTabbarDrag } from './use-tabbar-drag';
import { useTabbarAutoScroll } from './use-tabbar-auto-scroll';
import { useTabbarEdgeShadows } from './use-tabbar-edge-shadows';

defineOptions({ name: 'AppTabBar' });

const router = useRouter();
const route = useRoute();
const store = useTabbarStore();

const stripRef = ref<HTMLElement | null>(null);
const { dragging } = useTabbarDrag(stripRef);
const { overflowed, moreStart, moreEnd, scrollTimelineSupported, updateOverflowState } =
  useTabbarEdgeShadows({ stripRef, store });
useTabbarAutoScroll({
  stripRef,
  store,
  dragging,
  activeSelector: TAB_ACTIVE_SELECTOR,
  marginVar: TABBAR_SHADOW_MARGIN_VAR,
  onContainerResize: updateOverflowState,
});

function onWheel(e: WheelEvent) {
  const el = stripRef.value;
  if (!el || el.scrollWidth <= el.clientWidth) return;
  el.scrollLeft += Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
}

const commands = useTabbarCommands();

const currentTab = computed(() => store.tabs.find((tab) => tab.fullPath === route.fullPath));
const refreshingCurrent = computed(() => {
  const tab = currentTab.value;
  return tab !== undefined && store.isRefreshing(tabIdentityOf(tab));
});

function closeAndNavigate(tab: TabRecord) {
  void commands.closeTab(tabIdentityOf(tab));
}

const { menu, options: menuOptions, open: openContextMenu, select: onMenuSelect, close: closeMenu, onUpdateShow } =
  useTabbarContextMenu(commands);

async function refreshCurrent() {
  const target = currentTab.value;
  if (!target) return;
  await commands.refreshTab(tabIdentityOf(target));
}
</script>

<style scoped>
.strip-shell {
  --tabbar-shadow-size: 20px;
  timeline-scope: --strip-scroll;
}

.strip {
  scroll-padding-inline: var(--tabbar-shadow-size);
  scroll-timeline: --strip-scroll inline;
}

.tab-ghost {
  opacity: 0.35;
}

.shadow-anchor {
  width: var(--tabbar-shadow-size);
}

.strip-shell--scroll-shadow .shadow-anchor {
  opacity: 0;
}

.strip-shell--scroll-shadow .shadow-anchor[data-anchor='start'] {
  animation: tabbar-shadow-start linear both;
  animation-timeline: --strip-scroll;
  animation-range: 0 var(--tabbar-shadow-size);
}

.strip-shell--scroll-shadow .shadow-anchor[data-anchor='end'] {
  transform: scaleX(-1);
  animation: tabbar-shadow-end linear both;
  animation-timeline: --strip-scroll;
  animation-range: calc(100% - var(--tabbar-shadow-size)) 100%;
}

@keyframes tabbar-shadow-start {
  to {
    opacity: 1;
  }
}

@keyframes tabbar-shadow-end {
  from {
    opacity: 1;
  }
}

@supports not (animation-timeline: scroll()) {
  .strip-shell .shadow-anchor {
    opacity: 0;
    transition: opacity 0.2s;
  }

  .strip-shell.strip-shell--more-start .shadow-anchor[data-anchor='start'] {
    opacity: 1;
  }

  .strip-shell.strip-shell--more-end .shadow-anchor[data-anchor='end'] {
    opacity: 1;
  }
}
</style>
