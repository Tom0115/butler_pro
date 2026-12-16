import { readonly, ref, type Ref } from 'vue';
import { isClosable, tabIdentityOf, tabTitleOf, type TabDiscardTarget, type TabRecord } from './model';

export interface TabbarCommandsStore {
  readonly tabs: readonly TabRecord[];
  closeTab(fullPath: string): TabRecord | null;
  closeOthers(fullPath: string): TabRecord | null;
  closeAll(): TabRecord | null;
  refresh(fullPath: string): Promise<void>;
}

export interface TabbarCommandsDeps {
  store: TabbarCommandsStore;
  navigate: (fullPath: string) => void;
  confirmDiscard: (targets: readonly TabDiscardTarget[]) => Promise<boolean>;
  releaseGuards: (identities: readonly string[]) => void;
}

export interface TabbarCommands {
  readonly refreshing: Readonly<Ref<boolean>>;
  closeTab(tab: TabRecord): Promise<boolean>;
  closeOthers(fullPath: string): Promise<boolean>;
  closeAll(): Promise<boolean>;
  refreshTab(tab: TabRecord): Promise<boolean>;
}

function targetOf(tab: TabRecord): TabDiscardTarget {
  return { identity: tabIdentityOf(tab), label: tabTitleOf(tab) };
}

function targetsOf(tabs: readonly TabRecord[]): TabDiscardTarget[] {
  return tabs.map(targetOf);
}

function identitiesOf(tabs: readonly TabRecord[]): string[] {
  return tabs.map((tab) => tabIdentityOf(tab));
}

export function createTabbarCommands(deps: TabbarCommandsDeps): TabbarCommands {
  const refreshing = ref(false);

  function navigateAfterClose(next: TabRecord | null): void {
    if (next) deps.navigate(next.fullPath);
  }

  async function closeTab(tab: TabRecord): Promise<boolean> {
    if (!isClosable(tab)) return false;
    if (!(await deps.confirmDiscard([targetOf(tab)]))) return false;
    const next = deps.store.closeTab(tab.fullPath);
    deps.releaseGuards([tabIdentityOf(tab)]);
    navigateAfterClose(next);
    return true;
  }

  async function closeOthers(fullPath: string): Promise<boolean> {
    const target = deps.store.tabs.find((tab) => tab.fullPath === fullPath);
    if (!target) return false;
    const closing = deps.store.tabs.filter((tab) => isClosable(tab) && tab.fullPath !== fullPath);
    if (!(await deps.confirmDiscard(targetsOf(closing)))) return false;
    const next = deps.store.closeOthers(fullPath);
    deps.releaseGuards(identitiesOf(closing));
    navigateAfterClose(next);
    return true;
  }

  async function closeAll(): Promise<boolean> {
    const closing = deps.store.tabs.filter(isClosable);
    if (!(await deps.confirmDiscard(targetsOf(closing)))) return false;
    const next = deps.store.closeAll();
    deps.releaseGuards(identitiesOf(closing));
    navigateAfterClose(next);
    return true;
  }

  async function refreshTab(tab: TabRecord): Promise<boolean> {
    if (refreshing.value) return false;
    if (!(await deps.confirmDiscard([targetOf(tab)]))) return false;
    refreshing.value = true;
    deps.releaseGuards([tabIdentityOf(tab)]);
    try {
      await deps.store.refresh(tab.fullPath);
      return true;
    } finally {
      refreshing.value = false;
    }
  }

  return {
    refreshing: readonly(refreshing),
    closeTab,
    closeOthers,
    closeAll,
    refreshTab,
  };
}
