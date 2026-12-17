import {
  isClosable,
  normalizeEntity,
  pinnedFirst,
  pinnedPrefixLength,
  routeIdentityOf,
  tabIdentityOf,
  tabMetaOf,
  type TabRecord,
  type TabRouteInput,
} from './model';

export interface TabSnapshot {
  tabs: TabRecord[];
  visitOrder: string[];
  activeIdentity: string;
  activeFullPath: string;
}

export interface TabMutation {
  tabs: TabRecord[];
  visitOrder: string[];
  activeIdentity: string;
  activeFullPath: string;
  jumpTo: string | null;
  changed: boolean;
  closed: TabRecord[];
}

export type CloseJumpPolicy =
  | { kind: 'mru' }
  | { kind: 'prefer'; identity: string }
  | { kind: 'first' };

function keepState(prev: TabSnapshot): TabMutation {
  return {
    tabs: prev.tabs,
    visitOrder: prev.visitOrder,
    activeIdentity: prev.activeIdentity,
    activeFullPath: prev.activeFullPath,
    jumpTo: null,
    changed: false,
    closed: [],
  };
}

function nextState(
  prev: TabSnapshot,
  tabs: TabRecord[],
  visitOrder: string[],
  jumpTo: string | null = null,
  closed: TabRecord[] = [],
): TabMutation {
  const changed =
    tabs !== prev.tabs ||
    visitOrder !== prev.visitOrder ||
    jumpTo !== null ||
    closed.length > 0;
  return {
    tabs,
    visitOrder,
    activeIdentity: prev.activeIdentity,
    activeFullPath: prev.activeFullPath,
    jumpTo,
    changed,
    closed,
  };
}

function activationMutation(
  prev: TabSnapshot,
  route: TabRouteInput,
  identity: string,
  tabs: TabRecord[],
  visitOrder: string[],
): TabMutation {
  const changed =
    tabs !== prev.tabs ||
    visitOrder !== prev.visitOrder ||
    identity !== prev.activeIdentity ||
    route.fullPath !== prev.activeFullPath;
  return {
    tabs,
    visitOrder,
    activeIdentity: identity,
    activeFullPath: route.fullPath,
    jumpTo: null,
    changed,
    closed: [],
  };
}

function touchVisit(visitOrder: readonly string[], identity: string, retiredIdentity?: string): string[] {
  if (retiredIdentity === undefined && visitOrder[0] === identity) {
    return visitOrder as string[];
  }
  const kept = visitOrder.filter((item) => item !== identity && item !== retiredIdentity);
  return [identity, ...kept];
}

function pruneVisitOrder(visitOrder: readonly string[], tabs: readonly TabRecord[]): string[] {
  const live = new Set(tabs.map(tabIdentityOf));
  return visitOrder.filter((identity) => live.has(identity));
}

function mruTarget(visitOrder: readonly string[], tabs: readonly TabRecord[]): string | null {
  const live = new Set(tabs.map(tabIdentityOf));
  for (const identity of visitOrder) {
    if (live.has(identity)) return identity;
  }
  return null;
}

function neighborTarget(prev: TabSnapshot, tabs: readonly TabRecord[]): string | null {
  const index = prev.tabs.findIndex((tab) => tabIdentityOf(tab) === prev.activeIdentity);
  if (index < 0) return tabs[0] ? tabIdentityOf(tabs[0]) : null;
  const sameSlot = tabs[index];
  if (sameSlot) return tabIdentityOf(sameSlot);
  const left = tabs[index - 1];
  return left ? tabIdentityOf(left) : null;
}

function jumpAfterClose(
  prev: TabSnapshot,
  tabs: readonly TabRecord[],
  visitOrder: readonly string[],
  policy: CloseJumpPolicy,
): string | null {
  if (policy.kind === 'prefer') {
    if (tabs.some((tab) => tabIdentityOf(tab) === policy.identity)) return policy.identity;
    return tabs[0] ? tabIdentityOf(tabs[0]) : null;
  }
  if (policy.kind === 'first') return tabs[0] ? tabIdentityOf(tabs[0]) : null;
  return mruTarget(visitOrder, tabs) ?? neighborTarget(prev, tabs);
}

export function applyOpenTab(prev: TabSnapshot, route: TabRouteInput): TabMutation {
  const meta = tabMetaOf(route);
  const identity = routeIdentityOf(route);
  if (meta.hidden || !meta.cacheName) {
    const activated =
      identity !== prev.activeIdentity || route.fullPath !== prev.activeFullPath;
    if (!activated) return keepState(prev);
    return {
      tabs: prev.tabs,
      visitOrder: prev.visitOrder,
      activeIdentity: identity,
      activeFullPath: route.fullPath,
      jumpTo: null,
      changed: true,
      closed: [],
    };
  }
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
      return activationMutation(prev, route, identity, tabs, touchVisit(prev.visitOrder, identity));
    }
  }
  const samePath = prev.tabs.find((tab) => tab.fullPath === route.fullPath);
  if (samePath) {
    if (meta.tabKey !== undefined && samePath.tabKey !== meta.tabKey) {
      const retiredIdentity = tabIdentityOf(samePath);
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
      return activationMutation(prev, route, identity, tabs, touchVisit(prev.visitOrder, identity, retiredIdentity));
    }
    return activationMutation(prev, route, identity, prev.tabs, touchVisit(prev.visitOrder, identity));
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
  return activationMutation(prev, route, identity, tabs, touchVisit(prev.visitOrder, identity));
}

export function applySetEntity(prev: TabSnapshot, identity: string, entity: string | null): TabMutation {
  const index = prev.tabs.findIndex((tab) => tabIdentityOf(tab) === identity);
  if (index < 0) return keepState(prev);
  const label = normalizeEntity(entity);
  const current = prev.tabs[index];
  if (!current || current.entity === label) return keepState(prev);
  const tabs = prev.tabs.map((tab, i) => (i === index ? { ...tab, entity: label } : tab));
  return nextState(prev, tabs, prev.visitOrder);
}

export function applyCloseTabs(
  prev: TabSnapshot,
  identities: readonly string[],
  policy: CloseJumpPolicy,
): TabMutation {
  if (identities.length === 0) return keepState(prev);
  const targets = new Set(identities);
  const closed = prev.tabs.filter((tab) => targets.has(tabIdentityOf(tab)) && isClosable(tab));
  if (closed.length === 0) return keepState(prev);
  const closedIdentities = new Set(closed.map(tabIdentityOf));
  const tabs = prev.tabs.filter((tab) => !closedIdentities.has(tabIdentityOf(tab)));
  const visitOrder = pruneVisitOrder(prev.visitOrder, tabs);
  if (tabs.some((tab) => tabIdentityOf(tab) === prev.activeIdentity)) {
    return nextState(prev, tabs, visitOrder, null, closed);
  }
  return nextState(prev, tabs, visitOrder, jumpAfterClose(prev, tabs, visitOrder, policy), closed);
}

export function applyMove(prev: TabSnapshot, from: number, to: number): TabMutation {
  if (!Number.isInteger(from) || !Number.isInteger(to)) return keepState(prev);
  const anchor = pinnedPrefixLength(prev.tabs);
  const last = prev.tabs.length - 1;
  if (from < anchor || from > last) return keepState(prev);
  const index = Math.max(anchor, Math.min(to, last));
  if (from === index) return keepState(prev);
  const moved = prev.tabs[from];
  if (!moved) return keepState(prev);
  const without = prev.tabs.filter((_, i) => i !== from);
  const tabs = [...without.slice(0, index), moved, ...without.slice(index)];
  return nextState(prev, tabs, prev.visitOrder);
}

export function applyRestoreTabs(prev: TabSnapshot, closed: readonly TabRecord[]): TabMutation {
  const present = new Set(prev.tabs.map(tabIdentityOf));
  const missing = closed.filter((tab) => !present.has(tabIdentityOf(tab)));
  if (missing.length === 0) return keepState(prev);
  const tabs = pinnedFirst([...prev.tabs, ...missing]);
  const restoredIdentities = missing.map(tabIdentityOf);
  const visitOrder = [...restoredIdentities, ...prev.visitOrder];
  return nextState(prev, tabs, visitOrder);
}
