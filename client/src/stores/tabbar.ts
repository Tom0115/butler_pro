import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { RouteLocationNormalized } from 'vue-router';
import { ROUTE_DEFS } from '@/app/route-defs';

export interface TabRecord {
  fullPath: string;
  cacheName: string;
  title: string;
  closable: boolean;
  tabKey?: string;
}

const HOME_ROUTE_NAME = 'Dashboard';
const HOME_TAB: TabRecord = {
  fullPath: ROUTE_DEFS.Dashboard.path,
  cacheName: HOME_ROUTE_NAME,
  title: ROUTE_DEFS.Dashboard.title,
  closable: false,
};

export const useTabbarStore = defineStore('butler-tabbar', () => {
  const tabs = ref<TabRecord[]>([{ ...HOME_TAB }]);
  const cachedNames = ref<string[]>([HOME_TAB.cacheName]);
  const activeFullPath = ref(HOME_TAB.fullPath);
  const visitOrder = ref<string[]>([]);

  function cacheNameOf(route: RouteLocationNormalized): string {
    return String(route.meta.cacheName ?? route.name ?? '');
  }

  function touchVisit(fullPath: string, tabKey?: string) {
    visitOrder.value = visitOrder.value.filter((f) => {
      if (f === fullPath) return false;
      if (tabKey) {
        const same = tabs.value.find((t) => t.tabKey === tabKey);
        if (same && same.fullPath === f) return false;
      }
      return true;
    });
    visitOrder.value.unshift(fullPath);
  }

  function syncCache() {
    cachedNames.value = [...new Set(tabs.value.map((t) => t.cacheName))];
  }

  function openTab(route: RouteLocationNormalized) {
    activeFullPath.value = route.fullPath;
    syncCache();
    if (route.meta.hideTab) return;
    const cacheName = cacheNameOf(route);
    if (!cacheName) return;
    const tabKey = route.meta.tabKey;
    if (tabKey) {
      const exist = tabs.value.find((t) => t.tabKey === tabKey);
      if (exist) {
        exist.fullPath = route.fullPath;
        exist.cacheName = cacheName;
        exist.title = route.meta.title ?? cacheName;
        syncCache();
        touchVisit(route.fullPath, tabKey);
        return;
      }
    }
    if (tabs.value.some((t) => t.fullPath === route.fullPath)) {
      touchVisit(route.fullPath);
      return;
    }
    tabs.value.push({
      fullPath: route.fullPath,
      cacheName,
      title: route.meta.title ?? cacheName,
      closable: route.name !== HOME_ROUTE_NAME,
      ...(tabKey ? { tabKey } : {}),
    });
    touchVisit(route.fullPath, tabKey);
  }

  function closeTab(fullPath: string): TabRecord | null {
    const index = tabs.value.findIndex((t) => t.fullPath === fullPath);
    if (index < 0 || !tabs.value[index]?.closable) return null;
    const isActive = fullPath === activeFullPath.value;
    tabs.value.splice(index, 1);
    visitOrder.value = visitOrder.value.filter(
      (f) => f !== fullPath && tabs.value.some((t) => t.fullPath === f),
    );
    if (!isActive) return null;
    const mru = visitOrder.value
      .map((f) => tabs.value.find((t) => t.fullPath === f))
      .find((t) => t != null);
    return mru ?? tabs.value[index] ?? tabs.value[index - 1] ?? null;
  }

  function closeOthers(fullPath: string) {
    tabs.value = tabs.value.filter((t) => !t.closable || t.fullPath === fullPath);
    visitOrder.value = visitOrder.value.filter((f) => tabs.value.some((t) => t.fullPath === f));
  }

  function closeAll() {
    tabs.value = tabs.value.filter((t) => !t.closable);
    visitOrder.value = [];
  }

  function moveTab(from: number, to: number) {
    const index = Math.max(1, Math.min(to, tabs.value.length - 1));
    if (from < 1 || from === index) return;
    const [moved] = tabs.value.splice(from, 1);
    if (!moved) return;
    tabs.value.splice(index, 0, moved);
  }

  return {
    tabs,
    cachedNames,
    activeFullPath,
    openTab,
    closeTab,
    closeOthers,
    closeAll,
    moveTab,
  };
});
