import { computed, nextTick, ref, watch } from 'vue';
import { defineStore } from 'pinia';
import type { Router } from 'vue-router';
import {
  applyCloseTabs,
  applyMove,
  applyOpenTab,
  applyRestoreTabs,
  applySetEntity,
  type TabMutation,
  type TabSnapshot,
} from './actions';
import {
  TABBAR_INTERNAL,
  type CloseExecution,
  type RefreshClaim,
  type ReloadStatus,
  type TabbarInternal,
} from './internal';
import {
  createHomeTab,
  routeIdentityOf,
  tabIdentityOf,
  type TabRecord,
  type TabRouteInput,
} from './model';
import { browserTabbarStorage, loadTabs, saveTabs, type TabbarStorage } from './persistence';
import { closePlanStatus, refreshPlanStatus, type ClosePlanReady, type RefreshPlanReady, type TabPlanContext } from './plan';
import { reconcileTabRecords } from './reconcile';
import {
  beginReload,
  cachedTabNames,
  claimRefresh,
  emptyRefreshState,
  isRefreshActive,
  refreshTickOf,
  releaseRefresh,
  settleReload,
  type RefreshState,
} from './refresh';

export type { TabDiscardTarget, TabRecord } from './model';
export { isClosable, tabIdentityOf, tabTitleOf } from './model';

export const useTabbarStore = defineStore('butler-tabbar', () => {
  const home = createHomeTab();
  const tabs = ref<TabRecord[]>([{ ...home }]);
  const activeIdentity = ref<string>(tabIdentityOf(home));
  const activeFullPath = ref<string>(home.fullPath);
  const visitOrder = ref<string[]>([]);
  const refreshState = ref<RefreshState>(emptyRefreshState());

  const cachedNames = computed(() => cachedTabNames(tabs.value, refreshState.value));

  let boundStorage: TabbarStorage | null = null;
  let initialized = false;

  function snapshot(): TabSnapshot {
    return {
      tabs: tabs.value,
      visitOrder: visitOrder.value,
      activeIdentity: activeIdentity.value,
      activeFullPath: activeFullPath.value,
    };
  }

  function readContext(): TabPlanContext {
    return { tabs: tabs.value };
  }

  function commit(mutation: TabMutation) {
    if (!mutation.changed) return;
    tabs.value = mutation.tabs;
    visitOrder.value = mutation.visitOrder;
    activeIdentity.value = mutation.activeIdentity;
    activeFullPath.value = mutation.activeFullPath;
  }

  function resolveJump(mutation: TabMutation): TabRecord | null {
    if (!mutation.jumpTo) return null;
    return tabs.value.find((tab) => tabIdentityOf(tab) === mutation.jumpTo) ?? null;
  }

  function openTab(route: TabRouteInput) {
    commit(applyOpenTab(snapshot(), route));
  }

  function moveTab(from: number, to: number) {
    commit(applyMove(snapshot(), from, to));
  }

  function setTabEntity(route: TabRouteInput, entity: string | null) {
    commit(applySetEntity(snapshot(), routeIdentityOf(route), entity));
  }

  function reset() {
    const fresh = createHomeTab();
    tabs.value = [{ ...fresh }];
    visitOrder.value = [];
    activeIdentity.value = tabIdentityOf(fresh);
    activeFullPath.value = fresh.fullPath;
    refreshState.value = emptyRefreshState();
  }

  function isTabActive(tab: TabRecord): boolean {
    return tabIdentityOf(tab) === activeIdentity.value;
  }

  function renderKeyOf(route: TabRouteInput): string {
    const identity = routeIdentityOf(route);
    return `${identity}:${refreshTickOf(refreshState.value, identity)}`;
  }

  function isRefreshing(identity: string): boolean {
    return isRefreshActive(refreshState.value, identity);
  }

  function closeWithPlan(plan: ClosePlanReady): CloseExecution {
    if (closePlanStatus(readContext(), plan) !== 'current') {
      return { status: 'stale', closed: [], jumpTo: null };
    }
    const mutation = applyCloseTabs(snapshot(), plan.identities, plan.jumpPolicy);
    if (!mutation.changed) {
      return { status: 'stale', closed: [], jumpTo: null };
    }
    commit(mutation);
    return { status: 'closed', closed: mutation.closed, jumpTo: resolveJump(mutation) };
  }

  function restoreTabs(closed: readonly TabRecord[]) {
    commit(applyRestoreTabs(snapshot(), closed));
  }

  function beginRefresh(identity: string): RefreshClaim | null {
    const claimed = claimRefresh(refreshState.value, identity);
    if (!claimed) return null;
    refreshState.value = claimed;
    let settled = false;
    return {
      identity,
      async commit(plan: RefreshPlanReady): Promise<ReloadStatus> {
        if (settled) return 'stale';
        settled = true;
        try {
          const verdict = refreshPlanStatus(readContext(), plan);
          if (verdict !== 'current') return verdict;
          refreshState.value = beginReload(refreshState.value, identity);
          try {
            await nextTick();
          } finally {
            refreshState.value = settleReload(refreshState.value, identity);
          }
          return 'reloaded';
        } finally {
          refreshState.value = releaseRefresh(refreshState.value, identity);
        }
      },
      cancel() {
        if (settled) return;
        settled = true;
        refreshState.value = releaseRefresh(refreshState.value, identity);
      },
    };
  }

  const internal: TabbarInternal = {
    readContext,
    close: closeWithPlan,
    beginRefresh,
    restoreTabs,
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
    if (router.currentRoute.value.matched.length === 0) return;
    openTab(router.currentRoute.value);
  }

  watch(
    tabs,
    (value) => {
      if (boundStorage) saveTabs(boundStorage, value);
    },
  );

  return {
    tabs,
    cachedNames,
    activeFullPath,
    activeIdentity,
    openTab,
    moveTab,
    setTabEntity,
    renderKeyOf,
    isTabActive,
    isRefreshing,
    init,
    reset,
    [TABBAR_INTERNAL]: internal,
  };
});
