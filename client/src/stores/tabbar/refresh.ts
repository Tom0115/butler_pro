import { tabIdentityOf, type TabRecord } from './model';

export type RefreshPhase = 'pending' | 'reloading';

export interface RefreshState {
  readonly ticks: Record<string, number>;
  readonly phases: Record<string, RefreshPhase>;
}

export const emptyRefreshState = (): RefreshState => ({ ticks: {}, phases: {} });

export function refreshTickOf(state: RefreshState, identity: string): number {
  return state.ticks[identity] ?? 0;
}

export function isRefreshActive(state: RefreshState, identity: string): boolean {
  return state.phases[identity] !== undefined;
}

export function claimRefresh(state: RefreshState, identity: string): RefreshState | null {
  if (state.phases[identity] !== undefined) return null;
  return { ticks: state.ticks, phases: { ...state.phases, [identity]: 'pending' } };
}

export function beginReload(state: RefreshState, identity: string): RefreshState {
  const tick = (state.ticks[identity] ?? 0) + 1;
  return {
    ticks: { ...state.ticks, [identity]: tick },
    phases: { ...state.phases, [identity]: 'reloading' },
  };
}

export function settleReload(state: RefreshState, identity: string): RefreshState {
  if (state.phases[identity] !== 'reloading') return state;
  return { ticks: state.ticks, phases: { ...state.phases, [identity]: 'pending' } };
}

export function releaseRefresh(state: RefreshState, identity: string): RefreshState {
  if (state.phases[identity] === undefined) return state;
  const phases = { ...state.phases };
  delete phases[identity];
  return { ticks: state.ticks, phases };
}

export function cachedTabNames(tabs: readonly TabRecord[], state: RefreshState): string[] {
  const counts = new Map<string, number>();
  for (const tab of tabs) counts.set(tab.cacheName, (counts.get(tab.cacheName) ?? 0) + 1);
  const evicted = new Set<string>();
  for (const tab of tabs) {
    if (state.phases[tabIdentityOf(tab)] === 'reloading' && counts.get(tab.cacheName) === 1) {
      evicted.add(tab.cacheName);
    }
  }
  return [...new Set(tabs.map((tab) => tab.cacheName))].filter((name) => !evicted.has(name));
}
