<template>
  <aside class="flex h-full w-[208px] shrink-0 flex-col border-r border-divider bg-surface">
    <div class="flex h-12 shrink-0 items-center px-4 text-14 font-semibold text-strong">
      管家进销存
    </div>
    <nav class="min-h-0 flex-1 overflow-y-auto">
      <n-menu
        :value="activeKey"
        :options="menuOptions"
        accordion
        @update:value="onSelect"
      />
    </nav>
  </aside>
</template>

<script setup lang="ts">
import { NAV_ENTRIES } from '@/app/nav-registry';
import { toMenuOptions } from '@/app/nav-adapter';
import { ROUTE_DEFS } from '@/app/route-defs';
import AppIcon from '@/components/ui/app-icon/AppIcon.vue';

const route = useRoute();
const router = useRouter();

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
