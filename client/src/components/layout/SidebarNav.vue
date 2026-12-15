<template>
  <aside
    class="flex h-full shrink-0 flex-col border-r border-divider bg-surface transition-[width] duration-200"
    :class="collapsed ? 'w-16' : 'w-[208px]'"
  >
    <div
      class="flex h-12 shrink-0 items-center px-4 text-14 font-semibold text-strong"
      :class="collapsed ? 'justify-center' : ''"
    >
      <app-icon
        v-if="collapsed"
        name="sparkles"
        class="text-24"
      />
      <span v-else>管家进销存</span>
    </div>
    <nav
      id="sidebar-nav-menu"
      class="min-h-0 flex-1"
    >
      <n-scrollbar class="h-full">
        <n-menu
          :value="activeKey"
          :options="menuOptions"
          :collapsed="collapsed"
          :collapsed-width="64"
          :collapsed-icon-size="22"
          accordion
          @update:value="onSelect"
        />
      </n-scrollbar>
    </nav>
    <div class="flex h-12 shrink-0 items-center border-t border-divider px-4">
      <button
        type="button"
        class="flex h-8 w-8 items-center justify-center rounded-chip text-16 text-secondary hover:bg-surface-hover hover:text-strong"
        :aria-label="collapsed ? '展开侧栏' : '收起侧栏'"
        :aria-expanded="!collapsed"
        aria-controls="sidebar-nav-menu"
        @click="layout.toggleSidebar()"
      >
        <app-icon :name="collapsed ? 'chevrons-right' : 'chevrons-left'" />
      </button>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { NAV_ENTRIES } from '@/app/nav-registry';
import { toMenuOptions } from '@/app/nav-adapter';
import { ROUTE_DEFS } from '@/app/route-defs';
import AppIcon from '@/components/ui/app-icon/AppIcon.vue';
import { useLayoutStore } from '@/stores/layout';

const route = useRoute();
const router = useRouter();
const layout = useLayoutStore();
const collapsed = computed(() => layout.sidebarCollapsed);

const menuOptions = toMenuOptions(NAV_ENTRIES, (name) => () => h(AppIcon, { name }));

const activeKey = computed(() => {
  if (typeof route.meta.activeNav === 'string') return route.meta.activeNav;
  return String(route.name ?? '');
});

function onSelect(key: string) {
  if (!Object.hasOwn(ROUTE_DEFS, key)) return;
  void router.push({ name: key });
}
</script>
