import {
  isClosable,
  normalizeEntity,
  pinnedFirst,
  pinnedPrefixLength,
  tabIdentityOf,
  tabMetaOf,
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
  changed: boolean;
  closed: TabRecord[];
}

export type CloseJumpPolicy =
  | { kind: 'mru' }
  | { kind: 'prefer'; fullPath: string }
  | { kind: 'first' };

function unchanged(prev: TabSnapshot): TabMutation {
  return { tabs: prev.tabs, order: prev.order, jumpTo: null, changed: false, closed: [] };
}

function updated(
  tabs: TabRecord[],
  order: string[],
  jumpTo: string | null = null,
  closed: TabRecord[] = [],
): TabMutation {
  return { tabs, order, jumpTo, changed: true, closed };
}

function touchVisit(
  order: readonly string[],
  tabs: readonly TabRecord[],
  fullPath: string,
  identity: string,
): string[] {
  const stale = new Set<string>([fullPath]);
  for (const tab of tabs) {
    if (tabIdentityOf(tab) === identity) stale.add(tab.fullPath);
  }
  const kept = order.filter((path) => !stale.has(path));
  return [fullPath, ...kept];
}

function pruneOrder(order: readonly string[], tabs: readonly TabRecord[]): string[] {
  const live = new Set(tabs.map((tab) => tab.fullPath));
  return order.filter((path) => live.has(path));
}

function mruTarget(order: readonly string[], tabs: readonly TabRecord[]): string | null {
  const live = new Set(tabs.map((tab) => tab.fullPath));
  for (const path of order) {
    if (live.has(path)) return path;
  }
  return null;
}

function neighborTarget(
  prev: TabSnapshot,
  tabs: readonly TabRecord[],
): string | null {
  const index = prev.tabs.findIndex((tab) => tab.fullPath === prev.activeFullPath);
  if (index < 0) return tabs[0]?.fullPath ?? null;
  return tabs[index]?.fullPath ?? tabs[index - 1]?.fullPath ?? null;
}

function jumpAfterClose(
  prev: TabSnapshot,
  tabs: readonly TabRecord[],
  order: readonly string[],
  policy: CloseJumpPolicy,
): string | null {
  if (policy.kind === 'prefer') {
    return tabs.some((tab) => tab.fullPath === policy.fullPath)
      ? policy.fullPath
      : (tabs[0]?.fullPath ?? null);
  }
  if (policy.kind === 'first') return tabs[0]?.fullPath ?? null;
  return mruTarget(order, tabs) ?? neighborTarget(prev, tabs);
}

export function applyOpenTab(prev: TabSnapshot, route: TabRouteInput): TabMutation {
  const meta = tabMetaOf(route);
  if (meta.hidden || !meta.cacheName) return unchanged(prev);
  const identity = meta.tabKey ?? route.fullPath;
  if (meta.tabKey !== undefined) {
    const current = prev.tabs.find((tab) => tab.tabKey === meta.tabKey);
    if (current) {
      const tabs = pinnedFirst(
        prev.tabs.map((tab) =>
          tab === current
            ? {
                ...tab,
                fullPath: route.fullPath,
                cacheName: meta.cacheName,
                title: meta.title,
                affix: meta.affix,
                entity: undefined,
              }
            : tab,
        ),
      );
      return updated(tabs, touchVisit(prev.order, prev.tabs, route.fullPath, identity));
    }
  }
  const samePath = prev.tabs.find((tab) => tab.fullPath === route.fullPath);
  if (samePath) {
    if (meta.tabKey !== undefined && samePath.tabKey !== meta.tabKey) {
      const tabs = pinnedFirst(
        prev.tabs.map((tab) =>
          tab === samePath
            ? {
                ...tab,
                tabKey: meta.tabKey,
                cacheName: meta.cacheName,
                title: meta.title,
                affix: meta.affix,
                entity: undefined,
              }
            : tab,
        ),
      );
      return updated(tabs, touchVisit(prev.order, prev.tabs, route.fullPath, identity));
    }
    return updated(prev.tabs, touchVisit(prev.order, prev.tabs, route.fullPath, identity));
  }
  const created: TabRecord = {
    fullPath: route.fullPath,
    cacheName: meta.cacheName,
    title: meta.title,
    affix: meta.affix,
    ...(meta.tabKey !== undefined ? { tabKey: meta.tabKey } : {}),
  };
  const anchor = pinnedPrefixLength(prev.tabs);
  const tabs = meta.affix
    ? [...prev.tabs.slice(0, anchor), created, ...prev.tabs.slice(anchor)]
    : [...prev.tabs, created];
  return updated(tabs, touchVisit(prev.order, prev.tabs, route.fullPath, identity));
}

export function applySetEntity(prev: TabSnapshot, fullPath: string, entity: string | null): TabMutation {
  const index = prev.tabs.findIndex((tab) => tab.fullPath === fullPath);
  if (index < 0) return unchanged(prev);
  const label = normalizeEntity(entity);
  const current = prev.tabs[index];
  if (!current || current.entity === label) return unchanged(prev);
  const tabs = prev.tabs.map((tab, i) => (i === index ? { ...tab, entity: label } : tab));
  return updated(tabs, prev.order);
}

export function applyCloseTabs(
  prev: TabSnapshot,
  fullPaths: readonly string[],
  policy: CloseJumpPolicy,
): TabMutation {
  if (fullPaths.length === 0) return unchanged(prev);
  const targets = new Set(fullPaths);
  const closed = prev.tabs.filter((tab) => targets.has(tab.fullPath) && isClosable(tab));
  if (closed.length === 0) return unchanged(prev);
  const closedPaths = new Set(closed.map((tab) => tab.fullPath));
  const tabs = prev.tabs.filter((tab) => !closedPaths.has(tab.fullPath));
  const order = pruneOrder(prev.order, tabs);
  if (tabs.some((tab) => tab.fullPath === prev.activeFullPath)) {
    return updated(tabs, order, null, closed);
  }
  return updated(tabs, order, jumpAfterClose(prev, tabs, order, policy), closed);
}

export function applyMove(prev: TabSnapshot, from: number, to: number): TabMutation {
  if (!Number.isInteger(from) || !Number.isInteger(to)) return unchanged(prev);
  const anchor = pinnedPrefixLength(prev.tabs);
  const last = prev.tabs.length - 1;
  if (from < anchor || from > last) return unchanged(prev);
  const index = Math.max(anchor, Math.min(to, last));
  if (from === index) return unchanged(prev);
  const moved = prev.tabs[from];
  if (!moved) return unchanged(prev);
  const without = prev.tabs.filter((_, i) => i !== from);
  const tabs = [...without.slice(0, index), moved, ...without.slice(index)];
  return updated(tabs, prev.order);
}
