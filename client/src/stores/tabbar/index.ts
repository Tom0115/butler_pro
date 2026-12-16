import { computed, nextTick, ref, watch } from 'vue';
import { defineStore } from 'pinia';
import type { Router } from 'vue-router';
import {
  applyClose,
  applyCloseAll,
  applyCloseOthers,
  applyMove,
  applyOpenTab,
  applySetEntity,
  type TabMutation,
  type TabSnapshot,
} from './actions';
import { createHomeTab, type TabRecord, type TabRouteInput } from './model';
import { browserTabbarStorage, loadTabs, saveTabs, type TabbarStorage } from './persistence';
import { reconcileTabRecords } from './reconcile';

export type { TabDiscardTarget, TabRecord } from './model';
export { isClosable, tabIdentityOf, tabTitleOf } from './model';

export const useTabbarStore = defineStore('butler-tabbar', () => {
  const home = createHomeTab();
  const tabs = ref<TabRecord[]>([{ ...home }]);
  const activeFullPath = ref<string>(home.fullPath);
  const order = ref<string[]>([]);
  const refreshTicks = ref<Record<string, number>>({});
  const refreshingNames = ref<string[]>([]);

  const cachedNames = computed(() => {
    const refreshing = new Set(refreshingNames.value);
    return [...new Set(tabs.value.map((t) => t.cacheName))].filter((name) => !refreshing.has(name));
  });

  let boundStorage: TabbarStorage | null = null;
  let initialized = false;

  function snapshot(): TabSnapshot {
    return { tabs: tabs.value, order: order.value, activeFullPath: activeFullPath.value };
  }

  function commit(mutation: TabMutation) {
    tabs.value = mutation.tabs;
    order.value = mutation.order;
  }

  function resolveJump(mutation: TabMutation): TabRecord | null {
    if (!mutation.jumpTo) return null;
    return tabs.value.find((t) => t.fullPath === mutation.jumpTo) ?? null;
  }

  function openTab(route: TabRouteInput) {
    activeFullPath.value = route.fullPath;
    commit(applyOpenTab(snapshot(), route));
  }

  function closeTab(fullPath: string): TabRecord | null {
    const mutation = applyClose(snapshot(), fullPath);
    if (!mutation) return null;
    commit(mutation);
    return resolveJump(mutation);
  }

  function closeOthers(fullPath: string): TabRecord | null {
    const mutation = applyCloseOthers(snapshot(), fullPath);
    commit(mutation);
    return resolveJump(mutation);
  }

  function closeAll(): TabRecord | null {
    const mutation = applyCloseAll(snapshot());
    commit(mutation);
    return resolveJump(mutation);
  }

  function moveTab(from: number, to: number) {
    tabs.value = applyMove(tabs.value, from, to);
  }

  function setTabEntity(fullPath: string, entity: string | null) {
    tabs.value = applySetEntity(snapshot(), fullPath, entity).tabs;
  }

  function refreshTickFor(fullPath: string): number {
    return refreshTicks.value[fullPath] ?? 0;
  }

  async function refresh(fullPath: string) {
    refreshTicks.value = { ...refreshTicks.value, [fullPath]: refreshTickFor(fullPath) + 1 };
    const tab = tabs.value.find((t) => t.fullPath === fullPath);
    if (!tab) return;
    if (tabs.value.filter((t) => t.cacheName === tab.cacheName).length !== 1) return;
    refreshingNames.value = [...refreshingNames.value, tab.cacheName];
    await nextTick();
    refreshingNames.value = refreshingNames.value.filter((name) => name !== tab.cacheName);
  }

  function init(router: Router, storage: TabbarStorage | null = browserTabbarStorage()) {
    if (initialized) return;
    initialized = true;
    boundStorage = storage;
    if (!storage) return;
    const saved = loadTabs(storage);
    if (!saved) return;
    const { tabs: hydrated } = reconcileTabRecords(saved, (fullPath) => router.resolve(fullPath));
    if (hydrated.length === 0) return;
    if (!hydrated.some((t) => t.affix)) hydrated.unshift(createHomeTab());
    tabs.value = hydrated;
    openTab(router.currentRoute.value);
  }

  watch(
    tabs,
    (value) => {
      if (boundStorage) saveTabs(boundStorage, value);
    },
    { deep: true },
  );

  return {
    tabs,
    cachedNames,
    activeFullPath,
    openTab,
    closeTab,
    closeOthers,
    closeAll,
    moveTab,
    setTabEntity,
    refresh,
    refreshTickFor,
    init,
  };
});
