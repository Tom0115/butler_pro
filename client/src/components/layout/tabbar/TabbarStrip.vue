<template>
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
      <tabbar-strip-item
        v-for="tab in store.tabs"
        :key="tab.fullPath"
        :tab="tab"
        :active="store.isTabActive(tab)"
        @activate="onActivate"
        @close="onClose"
        @contextmenu="onContextMenu"
      />
    </div>
    <div
      v-if="overflowed"
      class="shadow-anchor pointer-events-none absolute inset-y-0 right-0 z-10 shadow-edge"
      data-anchor="end"
    />
  </div>
</template>

<script setup lang="ts">
import { useTabbarStore, type TabRecord } from '@/stores/tabbar';
import TabbarStripItem from './TabbarStripItem.vue';
import { TAB_ACTIVE_SELECTOR, TABBAR_SHADOW_MARGIN_VAR } from './tabbar-dom';
import { useTabbarAutoScroll } from './use-tabbar-auto-scroll';
import { useTabbarDrag } from './use-tabbar-drag';
import { useTabbarEdgeShadows } from './use-tabbar-edge-shadows';

defineOptions({ name: 'TabbarStrip' });

const emit = defineEmits<{
  activate: [tab: TabRecord];
  close: [tab: TabRecord];
  contextmenu: [event: MouseEvent, tab: TabRecord];
}>();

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

function onActivate(tab: TabRecord) {
  emit('activate', tab);
}

function onClose(tab: TabRecord) {
  emit('close', tab);
}

function onContextMenu(event: MouseEvent, tab: TabRecord) {
  emit('contextmenu', event, tab);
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
