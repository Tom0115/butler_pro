import { HOME_ROUTE_KEY, ROUTE_DEFS } from '@/app/route-defs';

export interface TabRecord {
  fullPath: string;
  cacheName: string;
  title: string;
  affix: boolean;
  tabKey?: string;
  entity?: string;
}

export function tabTitleOf(tab: TabRecord): string {
  return tab.entity ? `${tab.title} · ${tab.entity}` : tab.title;
}

export function isClosable(tab: TabRecord): boolean {
  return !tab.affix;
}

export function tabIdentityOf(source: { fullPath: string; tabKey?: string }): string {
  return source.tabKey ?? source.fullPath;
}

export interface TabDiscardTarget {
  readonly identity: string;
  readonly label?: string;
}

export function createHomeTab(): TabRecord {
  const home = ROUTE_DEFS[HOME_ROUTE_KEY];
  return { fullPath: home.path, cacheName: HOME_ROUTE_KEY, title: home.title, affix: true };
}

export interface TabRouteInput {
  fullPath: string;
  name?: unknown;
  matched?: readonly unknown[];
  meta: {
    title?: string;
    cacheName?: string;
    tabKey?: string;
    hideTab?: boolean;
    affix?: boolean;
  };
}

export function cacheNameOf(route: TabRouteInput): string {
  return route.meta.cacheName ?? String(route.name ?? '');
}
