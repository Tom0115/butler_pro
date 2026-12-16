<template>
  <div class="flex h-tabbar flex-none items-center gap-1 border-b border-divider bg-surface px-2">
    <div
      ref="shellRef"
      class="strip-shell relative min-w-0 flex-1"
      :class="SCROLL_TIMELINE_SUPPORTED && overflowed ? 'strip-shell--scroll-shadow' : undefined"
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
        @dragover.prevent="onStripDragOver"
      >
        <div
          v-for="tab in store.tabs"
          :key="tab.fullPath"
          draggable="true"
          :data-active="isTabActive(tab) ? 'true' : 'false'"
          class="flex h-7 flex-none cursor-pointer select-none items-center gap-1 rounded-chip px-3 text-14 transition-colors"
          :class="
            isTabActive(tab)
              ? 'bg-primary-bg text-primary-text'
              : 'text-secondary hover:bg-surface-hover hover:text-strong'
          "
          @click="!isTabActive(tab) && router.push(tab.fullPath)"
          @contextmenu.prevent="openContextMenu($event, tab)"
          @dragstart="onDragStart(tab, $event)"
          @dragend="onDragEnd"
        >
          <app-icon
            v-if="tab.affix"
            name="home"
            class="text-14"
          />
          <span class="max-w-40 truncate">{{ tabTitleOf(tab) }}</span>
          <span
            v-if="isClosable(tab)"
            role="button"
            aria-label="关闭页签"
            class="flex h-4 w-4 items-center justify-center rounded-minor text-icon-placeholder transition-colors hover:bg-surface-veil-hover hover:text-icon-secondary"
            @click.stop="closeAndNavigate(tab)"
          >
            <app-icon
              name="x"
              class="text-14"
            />
          </span>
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
      :disabled="refreshing"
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
import { useTabbarStore, isClosable, tabTitleOf, type TabRecord } from '@/stores/tabbar';
import { tabGuardKeyOf, tabGuardOf } from '@/composables/tab-guard';
import { useTabbarAutoscroll } from './use-tabbar-autoscroll';
import { useTabbarContextMenu } from './use-tabbar-context-menu';

defineOptions({ name: 'AppTabBar' });

const router = useRouter();
const route = useRoute();
const store = useTabbarStore();

const stripRef = ref<HTMLElement | null>(null);
const shellRef = ref<HTMLElement | null>(null);

function onWheel(e: WheelEvent) {
  const el = stripRef.value;
  if (!el || el.scrollWidth <= el.clientWidth) return;
  el.scrollLeft += Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
}

function isTabActive(tab: TabRecord): boolean {
  return tab.fullPath === store.activeFullPath;
}

function scrollActiveIntoView() {
  const el = stripRef.value;
  const active = el?.querySelector<HTMLElement>('[data-active="true"]');
  if (!el || !active || dragFullPath.value != null) return;
  const shadowSize = parseFloat(getComputedStyle(el).getPropertyValue('--tabbar-shadow-size')) || 0;
  const margin = Math.max(shadowSize, Math.min(24, Math.max(8, el.clientWidth / 12)));
  const left = active.offsetLeft;
  const right = left + active.offsetWidth;
  const maxScrollLeft = el.scrollWidth - el.clientWidth;
  let target: number | undefined;
  if (left - margin < el.scrollLeft) target = Math.max(left - margin, 0);
  else if (right + margin > el.scrollLeft + el.clientWidth)
    target = Math.min(right - el.clientWidth + margin, maxScrollLeft);
  if (target === undefined) return;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  el.scrollTo({ left: target, behavior: reduceMotion ? 'auto' : 'smooth' });
}

const SCROLL_TIMELINE_SUPPORTED = CSS.supports('animation-timeline', 'scroll()');

const overflowed = ref(false);
let fadeObserver: IntersectionObserver | null = null;
let boxObserver: ResizeObserver | null = null;

function updateOverflowState() {
  const el = stripRef.value;
  if (el) overflowed.value = el.scrollWidth > el.clientWidth;
}

function rebindFadeObserver() {
  const el = stripRef.value;
  const shell = shellRef.value;
  if (!el || !shell) return;
  fadeObserver?.disconnect();
  const first = el.firstElementChild;
  const last = el.lastElementChild;
  if (!first || !last) return;
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        shell.classList.toggle(entry.target === first ? 'strip-shell--more-start' : 'strip-shell--more-end', entry.intersectionRatio < 1);
      }
    },
    { root: el, threshold: 1, rootMargin: '1px' },
  );
  observer.observe(first);
  observer.observe(last);
  fadeObserver = observer;
}

onMounted(() => {
  void nextTick(() => {
    scrollActiveIntoView();
    updateOverflowState();
    if (!SCROLL_TIMELINE_SUPPORTED) rebindFadeObserver();
  });
  boxObserver = new ResizeObserver(updateOverflowState);
  if (stripRef.value) boxObserver.observe(stripRef.value);
});

watch(
  () => route.fullPath,
  () => {
    scrollActiveIntoView();
    updateOverflowState();
  },
  { flush: 'post' },
);

watch(
  () => store.tabs.length,
  () => {
    updateOverflowState();
    if (!SCROLL_TIMELINE_SUPPORTED) rebindFadeObserver();
  },
  { flush: 'post' },
);

onBeforeUnmount(() => {
  boxObserver?.disconnect();
  fadeObserver?.disconnect();
  boxObserver = null;
  fadeObserver = null;
});

async function closeAndNavigate(tab: TabRecord) {
  if (!isClosable(tab)) return;
  const check = tabGuardOf(tab.tabKey ?? tab.fullPath);
  if (check && !(await check())) return;
  const next = store.closeTab(tab.fullPath);
  if (next) void router.push(next.fullPath);
}

const { menu, options: menuOptions, open: openContextMenu, select: onMenuSelect, close: closeMenu, onUpdateShow } =
  useTabbarContextMenu(closeAndNavigate);

const refreshing = ref(false);

async function refreshCurrent() {
  if (refreshing.value) return;
  const key = tabGuardKeyOf(route.meta.tabKey, route.fullPath);
  const check = tabGuardOf(key);
  if (check && !(await check())) return;
  refreshing.value = true;
  try {
    await store.refresh(route.fullPath);
  } finally {
    refreshing.value = false;
  }
}

const dragFullPath = ref<string | null>(null);
let lastDragX = 0;

const autoscroll = useTabbarAutoscroll(stripRef, () => applyDropAt(lastDragX));

function onDragStart(tab: TabRecord, e: DragEvent) {
  dragFullPath.value = tab.fullPath;
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', tab.title);
  }
}

function resolveDropIndex(clientX: number): number | null {
  const el = stripRef.value;
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  const x = Math.min(Math.max(clientX - rect.left + el.scrollLeft, 0), el.scrollWidth);
  const tabs = Array.from(el.children) as HTMLElement[];
  for (let i = 0; i < tabs.length; i++) {
    if (tabs[i].offsetLeft + tabs[i].offsetWidth / 2 > x) return i;
  }
  return Math.max(tabs.length - 1, 0);
}

function applyDropAt(clientX: number) {
  const target = resolveDropIndex(clientX);
  const from = store.tabs.findIndex((t) => t.fullPath === dragFullPath.value);
  if (target != null && from >= 0 && from !== target) store.moveTab(from, target);
}

function onStripDragOver(e: DragEvent) {
  if (dragFullPath.value == null) return;
  lastDragX = e.clientX;
  autoscroll.update(e.clientX);
  applyDropAt(e.clientX);
}

function onDragEnd() {
  dragFullPath.value = null;
  autoscroll.stop();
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
