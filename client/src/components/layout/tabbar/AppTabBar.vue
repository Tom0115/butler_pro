<template>
  <div class="flex h-tabbar flex-none items-center border-b border-divider bg-surface px-2">
    <div
      ref="stripRef"
      class="relative flex min-w-0 flex-1 select-none items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      <div
        v-for="(tab, index) in store.tabs"
        :key="tab.fullPath"
        :data-active="isTabActive(tab) ? 'true' : 'false'"
        class="flex h-7 flex-none cursor-pointer select-none items-center gap-1 rounded-chip px-3 text-14 transition-colors"
        :class="
          isTabActive(tab)
            ? 'bg-primary-bg text-primary-text'
            : 'text-secondary hover:bg-surface-hover hover:text-strong'
        "
        @click="!isTabActive(tab) && router.push(tab.fullPath)"
      >
        <app-icon
          v-if="index === 0"
          name="home"
          class="text-14"
        />
        <span class="max-w-40 truncate">{{ tab.title }}</span>
        <span
          v-if="tab.closable"
          role="button"
          aria-label="关闭页签"
          class="flex h-4 w-4 items-center justify-center rounded-minor text-icon-placeholder transition-colors hover:text-icon-secondary"
          :class="isTabActive(tab) ? 'hover:bg-primary-border' : 'hover:bg-surface-pressed'"
          @click.stop="close(tab)"
        >
          <app-icon
            name="x"
            class="text-12"
          />
        </span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useTabbarStore, type TabRecord } from '@/stores/tabbar';

defineOptions({ name: 'AppTabBar' });

const router = useRouter();
const route = useRoute();
const store = useTabbarStore();

const stripRef = ref<HTMLElement | null>(null);

function isTabActive(tab: TabRecord): boolean {
  return tab.fullPath === route.fullPath;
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

watch(
  () => route.fullPath,
  () => {
    store.openTab(route);
    scrollActiveIntoView();
  },
  { immediate: true, flush: 'post' },
);

function close(tab: TabRecord) {
  const next = store.closeTab(tab.fullPath);
  if (next) void router.push(next.fullPath);
}
</script>
