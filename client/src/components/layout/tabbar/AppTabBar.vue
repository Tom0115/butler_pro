<template>
  <div class="flex h-tabbar flex-none items-center gap-1 border-b border-divider bg-surface px-2">
    <div
      ref="stripRef"
      class="relative flex min-w-0 flex-1 select-none items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      :class="maskClass"
      @wheel.prevent="onWheel"
      @dragover.prevent="onStripDragOver"
      @scroll.passive="updateOverflow"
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
        <span class="max-w-40 truncate">{{ tab.title }}</span>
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
import { useTabbarStore, isClosable, type TabRecord } from '@/stores/tabbar';
import { tabGuardKeyOf, tabGuardOf } from '@/composables/tab-guard';
import { useTabbarAutoscroll } from './use-tabbar-autoscroll';
import { useTabbarContextMenu } from './use-tabbar-context-menu';

defineOptions({ name: 'AppTabBar' });

const router = useRouter();
const route = useRoute();
const store = useTabbarStore();

const stripRef = ref<HTMLElement | null>(null);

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
  if (!el || !active) return;
  const left = active.offsetLeft;
  const right = left + active.offsetWidth;
  if (left < el.scrollLeft) el.scrollLeft = left;
  else if (right > el.scrollLeft + el.clientWidth) el.scrollLeft = right - el.clientWidth;
}

const overflow = reactive({ left: false, right: false });

function updateOverflow() {
  const el = stripRef.value;
  if (!el) {
    overflow.left = false;
    overflow.right = false;
    return;
  }
  const max = el.scrollWidth - el.clientWidth;
  overflow.left = el.scrollLeft > 1;
  overflow.right = max > 1 && el.scrollLeft < max - 1;
}

const maskClass = computed(() => {
  if (overflow.left && overflow.right) return 'strip-mask-both';
  if (overflow.left) return 'strip-mask-left';
  if (overflow.right) return 'strip-mask-right';
  return undefined;
});

onMounted(() => {
  void nextTick(() => {
    scrollActiveIntoView();
    updateOverflow();
  });
});

watch(
  () => route.fullPath,
  () => {
    scrollActiveIntoView();
    updateOverflow();
  },
  { flush: 'post' },
);

watch(
  () => store.tabs.length,
  () => {
    updateOverflow();
  },
  { flush: 'post' },
);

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
.strip-mask-left {
  mask-image: linear-gradient(to right, transparent, black 24px);
}

.strip-mask-right {
  mask-image: linear-gradient(to left, transparent, black 24px);
}

.strip-mask-both {
  mask-image: linear-gradient(to right, transparent, black 24px, black calc(100% - 24px), transparent);
}
</style>
