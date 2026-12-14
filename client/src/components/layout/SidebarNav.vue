<template>
  <aside class="flex h-full w-[208px] shrink-0 flex-col border-r border-divider bg-surface">
    <div class="flex h-12 shrink-0 items-center px-4 text-14 font-semibold text-strong">
      管家进销存
    </div>
    <div class="shrink-0 px-3 pb-1">
      <button
        type="button"
        class="flex h-8 w-full items-center justify-center gap-2 rounded-control bg-primary text-13 font-medium text-inverse hover:bg-primary-hover"
        @click="openSaleNew"
      >
        <component :is="navIcons.plus" />
        销售开单
      </button>
    </div>
    <nav class="flex-1 overflow-y-auto py-2">
      <template
        v-for="group in mainGroups"
        :key="group.key"
      >
        <div
          v-if="group.label"
          class="flex h-6 items-center px-4 text-11 tracking-[0.5px] text-secondary"
        >
          {{ group.label }}
        </div>
        <RouterLink
          v-for="item in liveItemsOf(group.key)"
          :key="item.key"
          :to="{ name: item.route }"
          class="mx-2 flex h-8 items-center gap-2 rounded-control px-3 text-13 text-body hover:bg-surface-hover"
          :class="isActive(item) ? 'bg-primary-bg font-medium text-primary-text' : ''"
        >
          <component
            :is="navIcons[item.icon]"
            class="shrink-0"
          />
          <span class="truncate">{{ item.label }}</span>
          <span
            v-if="badgeCount(item) > 0"
            class="ml-auto inline-flex h-4 min-w-[18px] items-center justify-center rounded-chip bg-error px-1 font-mono text-11 text-inverse"
          >
            {{ badgeText(item) }}
          </span>
        </RouterLink>
      </template>
    </nav>
    <div class="shrink-0 border-t border-divider py-2">
      <template
        v-for="group in footerGroups"
        :key="group.key"
      >
        <div
          v-if="group.label"
          class="flex h-6 items-center px-4 text-11 tracking-[0.5px] text-secondary"
        >
          {{ group.label }}
        </div>
        <RouterLink
          v-for="item in liveItemsOf(group.key)"
          :key="item.key"
          :to="{ name: item.route }"
          class="mx-2 flex h-8 items-center gap-2 rounded-control px-3 text-13 text-body hover:bg-surface-hover"
          :class="isActive(item) ? 'bg-primary-bg font-medium text-primary-text' : ''"
        >
          <component
            :is="navIcons[item.icon]"
            class="shrink-0"
          />
          <span class="truncate">{{ item.label }}</span>
          <span
            v-if="badgeCount(item) > 0"
            class="ml-auto inline-flex h-4 min-w-[18px] items-center justify-center rounded-chip bg-error px-1 font-mono text-11 text-inverse"
          >
            {{ badgeText(item) }}
          </span>
        </RouterLink>
      </template>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { useRoute, useRouter } from 'vue-router';
import { NAV_GROUPS, NAV_ITEMS, type LiveNavItem, type NavItem } from '@/app/nav-registry';
import { navIcons } from '@/app/nav-icons';
import { useNavBadge, type BadgeToken } from '@/composables/use-nav-badges';
import type { Ref } from 'vue';

defineOptions({ name: 'SidebarNav' });

const route = useRoute();
const router = useRouter();

const mainGroups = NAV_GROUPS.filter((group) => group.section === 'main');
const footerGroups = NAV_GROUPS.filter((group) => group.section === 'footer');

function liveItemsOf(groupKey: string): LiveNavItem[] {
  return NAV_ITEMS.filter((item): item is LiveNavItem => item.phase === 'live' && item.group === groupKey);
}

const badgeRefs: Partial<Record<BadgeToken, Ref<number>>> = {};
for (const item of NAV_ITEMS) {
  if (item.phase === 'live' && item.badge && !(item.badge in badgeRefs)) {
    badgeRefs[item.badge] = useNavBadge(item.badge);
  }
}

function badgeCount(item: NavItem): number {
  return item.phase === 'live' && item.badge ? (badgeRefs[item.badge]?.value ?? 0) : 0;
}

function badgeText(item: NavItem): string {
  const count = badgeCount(item);
  return count > 99 ? '99+' : String(count);
}

function isActive(item: LiveNavItem): boolean {
  return route.name === item.route;
}

function openSaleNew(): void {
  void router.push({ name: 'SaleNew' });
}
</script>
