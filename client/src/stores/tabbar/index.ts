import { computed, nextTick, ref, watch } from 'vue';
import { defineStore } from 'pinia';
import type { Router } from 'vue-router';
import {
  applyCloseTabs,
  applyMove,
  applyOpenTab,
  applySetEntity,
  type TabMutation,
  type TabSnapshot,
} from './actions';
import { TABBAR_INTERNAL, type CloseExecution, type ReloadStatus, type TabbarInternal } from './internal';
import { createHomeTab, tabIdentityOf, type TabRecord, type TabRouteInput } from './model';
import { browserTabbarStorage, loadTabs, saveTabs, type TabbarStorage } from './persistence';
import { refreshPlanStatus, type ClosePlanReady, type RefreshPlanReady, type TabPlanContext } from './plan';
import { reconcileTabRecords } from './reconcile';

export type { TabDiscardTarget, TabRecord } from './model';
export { isClosable, tabIdentityOf, tabTitleOf } from './model';

type RefreshPhase = 'pending' | 'reloading';

export const useTabbarStore = defineStore('butler-tabbar', () => {
  const home = createHomeTab();
  const tabs = ref<TabRecord[]>([{ ...home }]);
  const activeFullPath = ref<string>(home.fullPath);
  const order = ref<string[]>([]);
  const revision = ref(0);
  const refreshTicks = ref<Record<string, number>>({});
  const refreshPhases = ref<Record<string, RefreshPhase>>({});

  const cachedNames = computed(() => {
    const counts = new Map<string, number>();
    for (const tab of tabs.value) counts.set(tab.cacheName, (counts.get(tab.cacheName) ?? 0) + 1);
    const excluded = new Set<string>();
    for (const tab of tabs.value) {
      if (refreshPhases.value[tabIdentityOf(tab)] === 'reloading' && counts.get(tab.cacheName) === 1) {
        excluded.add(tab.cacheName);
      }
    }
    return [...new Set(tabs.value.map((tab) => tab.cacheName))].filter((name) => !excluded.has(name));
  });

  let boundStorage: TabbarStorage | null = null;
  let initialized = false;

  function snapshot(): TabSnapshot {
    return { tabs: tabs.value, order: order.value, activeFullPath: activeFullPath.value };
  }

  function readContext(): TabPlanContext {
    return { tabs: tabs.value, revision: revision.value };
  }

  function commit(mutation: TabMutation) {
    if (!mutation.changed) return;
    tabs.value = mutation.tabs;
    order.value = mutation.order;
    revision.value += 1;
  }

  function resolveJump(mutation: TabMutation): TabRecord | null {
    if (!mutation.jumpTo) return null;
    return tabs.value.find((tab) => tab.fullPath === mutation.jumpTo) ?? null;
  }

  function writeRefreshPhase(identity: string, phase: RefreshPhase | null) {
    const next = { ...refreshPhases.value };
    if (phase) next[identity] = phase;
    else delete next[identity];
    refreshPhases.value = next;
  }

  function openTab(route: TabRouteInput) {
    activeFullPath.value = route.fullPath;
    commit(applyOpenTab(snapshot(), route));
  }

  function moveTab(from: number, to: number) {
    commit(applyMove(snapshot(), from, to));
  }

  function setTabEntity(fullPath: string, entity: string | null) {
    commit(applySetEntity(snapshot(), fullPath, entity));
  }

  function refreshTickFor(fullPath: string): number {
    return refreshTicks.value[fullPath] ?? 0;
  }

  function isRefreshing(identity: string): boolean {
    return refreshPhases.value[identity] !== undefined;
  }

  function closeWithPlan(plan: ClosePlanReady): CloseExecution {
    if (readContext().revision !== plan.revision) {
      return { status: 'stale', closed: [], jumpTo: null };
    }
    const mutation = applyCloseTabs(snapshot(), plan.fullPaths, plan.jumpPolicy);
    if (!mutation.changed) return { status: 'unchanged', closed: [], jumpTo: null };
    commit(mutation);
    return { status: 'closed', closed: mutation.closed, jumpTo: resolveJump(mutation) };
  }

  function beginRefresh(identity: string): boolean {
    if (refreshPhases.value[identity] !== undefined) return false;
    writeRefreshPhase(identity, 'pending');
    return true;
  }

  function endRefresh(identity: string) {
    if (refreshPhases.value[identity] === undefined) return;
    writeRefreshPhase(identity, null);
  }

  async function reloadWithPlan(plan: RefreshPlanReady): Promise<ReloadStatus> {
    const verdict = refreshPlanStatus(readContext(), plan);
    if (verdict === 'missing') return 'missing';
    if (verdict === 'stale') return 'stale';
    writeRefreshPhase(plan.identity, 'reloading');
    refreshTicks.value = { ...refreshTicks.value, [plan.fullPath]: refreshTickFor(plan.fullPath) + 1 };
    try {
      await nextTick();
    } finally {
      if (refreshPhases.value[plan.identity] === 'reloading') writeRefreshPhase(plan.identity, 'pending');
    }
    return 'reloaded';
  }

  const internal: TabbarInternal = {
    readContext,
    close: closeWithPlan,
    beginRefresh,
    endRefresh,
    reload: reloadWithPlan,
  };

  function init(router: Router, storage: TabbarStorage | null = browserTabbarStorage()) {
    if (initialized) return;
    initialized = true;
    boundStorage = storage;
    if (!storage) return;
    const saved = loadTabs(storage);
    if (!saved) return;
    const { tabs: hydrated } = reconcileTabRecords(saved, (fullPath) => router.resolve(fullPath));
    if (hydrated.length === 0) return;
    if (!hydrated.some((tab) => tab.affix)) hydrated.unshift(createHomeTab());
    tabs.value = hydrated;
    revision.value += 1;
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
    moveTab,
    setTabEntity,
    refreshTickFor,
    isRefreshing,
    init,
    [TABBAR_INTERNAL]: internal,
  };
});
