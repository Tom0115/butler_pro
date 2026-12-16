import {
  cacheNameOf,
  isClosable,
  type TabRecord,
  type TabRouteInput,
} from './model';

export interface TabSnapshot {
  tabs: TabRecord[];
  order: string[];
  activeFullPath: string;
}

export interface TabMutation {
  tabs: TabRecord[];
  order: string[];
  jumpTo: string | null;
}

export function touchVisit(order: string[], tabs: TabRecord[], fullPath: string, tabKey?: string): string[] {
  const kept = order.filter((f) => {
    if (f === fullPath) return false;
    if (tabKey) {
      const same = tabs.find((t) => t.fullPath === f);
      if (same?.tabKey === tabKey) return false;
    }
    return true;
  });
  return [fullPath, ...kept];
}

export function pruneOrder(order: string[], tabs: TabRecord[]): string[] {
  return order.filter((f) => tabs.some((t) => t.fullPath === f));
}

function mruTarget(order: string[], tabs: TabRecord[]): string | null {
  for (const f of order) {
    const tab = tabs.find((t) => t.fullPath === f);
    if (tab) return tab.fullPath;
  }
  return null;
}

export function applyOpenTab(prev: TabSnapshot, route: TabRouteInput): TabMutation {
  if (route.meta.hideTab) return { tabs: prev.tabs, order: prev.order, jumpTo: null };
  const cacheName = cacheNameOf(route);
  if (!cacheName) return { tabs: prev.tabs, order: prev.order, jumpTo: null };
  const title = route.meta.title ?? cacheName;
  const tabKey = route.meta.tabKey;
  if (tabKey) {
    const index = prev.tabs.findIndex((t) => t.tabKey === tabKey);
    if (index >= 0) {
      const order = touchVisit(prev.order, prev.tabs, route.fullPath, tabKey);
      const tabs = prev.tabs.map((t, i) =>
        i === index ? { ...t, fullPath: route.fullPath, cacheName, title, entity: undefined } : t,
      );
      return { tabs, order, jumpTo: null };
    }
  }
  if (prev.tabs.some((t) => t.fullPath === route.fullPath)) {
    return {
      tabs: prev.tabs,
      order: touchVisit(prev.order, prev.tabs, route.fullPath, tabKey),
      jumpTo: null,
    };
  }
  const tabs: TabRecord[] = [
    ...prev.tabs,
    {
      fullPath: route.fullPath,
      cacheName,
      title,
      affix: route.meta.affix === true,
      ...(tabKey ? { tabKey } : {}),
    },
  ];
  return { tabs, order: touchVisit(prev.order, tabs, route.fullPath, tabKey), jumpTo: null };
}

export function applySetEntity(prev: TabSnapshot, fullPath: string, entity: string | null): TabMutation {
  const index = prev.tabs.findIndex((t) => t.fullPath === fullPath);
  if (index < 0) return { tabs: prev.tabs, order: prev.order, jumpTo: null };
  const label = entity?.trim() ? entity.trim() : undefined;
  if ((prev.tabs[index] as TabRecord).entity === label) {
    return { tabs: prev.tabs, order: prev.order, jumpTo: null };
  }
  const tabs = prev.tabs.map((t, i) =>
    i === index ? { ...t, entity: label } : t,
  );
  return { tabs, order: prev.order, jumpTo: null };
}

export function applyClose(prev: TabSnapshot, fullPath: string): TabMutation | null {
  const index = prev.tabs.findIndex((t) => t.fullPath === fullPath);
  if (index < 0 || !isClosable(prev.tabs[index] as TabRecord)) return null;
  const isActive = fullPath === prev.activeFullPath;
  const tabs = prev.tabs.filter((_, i) => i !== index);
  const order = pruneOrder(
    prev.order.filter((f) => f !== fullPath),
    tabs,
  );
  if (!isActive) return { tabs, order, jumpTo: null };
  const jumpTo =
    mruTarget(order, tabs) ?? (tabs[index]?.fullPath ?? null) ?? (tabs[index - 1]?.fullPath ?? null);
  return { tabs, order, jumpTo };
}

export function applyCloseOthers(prev: TabSnapshot, fullPath: string): TabMutation {
  const tabs = prev.tabs.filter((t) => !isClosable(t) || t.fullPath === fullPath);
  const order = pruneOrder(prev.order, tabs);
  const activeSurvives = tabs.some((t) => t.fullPath === prev.activeFullPath);
  const jumpTo = activeSurvives
    ? null
    : (tabs.find((t) => t.fullPath === fullPath)?.fullPath ?? null);
  return { tabs, order, jumpTo };
}

export function applyCloseAll(prev: TabSnapshot): TabMutation {
  const tabs = prev.tabs.filter((t) => !isClosable(t));
  const activeSurvives = tabs.some((t) => t.fullPath === prev.activeFullPath);
  const jumpTo = activeSurvives ? null : (tabs[0]?.fullPath ?? null);
  return { tabs, order: [], jumpTo };
}

export function applyMove(tabs: TabRecord[], from: number, to: number): TabRecord[] {
  const anchor = tabs.filter((t) => t.affix).length;
  const index = Math.max(anchor, Math.min(to, tabs.length - 1));
  if (from < anchor || from === index) return tabs;
  const moved = tabs[from];
  if (!moved) return tabs;
  const without = tabs.filter((_, i) => i !== from);
  return [...without.slice(0, index), moved, ...without.slice(index)];
}
