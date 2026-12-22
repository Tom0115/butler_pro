import { APP_ROUTES, HOME_ROUTE_KEY } from '@/app/route-manifest';

export interface TabRecord {
  fullPath: string;
  cacheName: string;
  title: string;
  affix: boolean;
  tabKey?: string;
  entity?: string;
}

export interface TabDiscardTarget {
  readonly identity: string;
  readonly label?: string;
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

export interface TabMeta {
  cacheName: string;
  title: string;
  tabKey?: string;
  affix: boolean;
  hidden: boolean;
}

export function normalizeTabKey(value: string | undefined): string | undefined {
  const key = value?.trim();
  return key ? key : undefined;
}

export function normalizeEntity(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

export function tabTitleOf(tab: TabRecord): string {
  return tab.entity ? `${tab.title} · ${tab.entity}` : tab.title;
}

export function isClosable(tab: TabRecord): boolean {
  return !tab.affix;
}

export function tabIdentityOf(source: { fullPath: string; tabKey?: string }): string {
  return normalizeTabKey(source.tabKey) ?? source.fullPath;
}

export function routeIdentityOf(route: TabRouteInput): string {
  return tabMetaOf(route).tabKey ?? route.fullPath;
}

export function findTabByIdentity(tabs: readonly TabRecord[], identity: string): TabRecord | undefined {
  return tabs.find((tab) => tabIdentityOf(tab) === identity);
}

export function discardTargetOf(tab: TabRecord): TabDiscardTarget {
  return { identity: tabIdentityOf(tab), label: tabTitleOf(tab) };
}

export function createHomeTab(): TabRecord {
  const home = APP_ROUTES[HOME_ROUTE_KEY];
  return { fullPath: home.path, cacheName: HOME_ROUTE_KEY, title: home.title, affix: home.affix };
}

export function cacheNameOf(route: TabRouteInput): string {
  return route.meta.cacheName ?? String(route.name ?? '');
}

export function tabMetaOf(route: TabRouteInput): TabMeta {
  const cacheName = cacheNameOf(route);
  const tabKey = normalizeTabKey(route.meta.tabKey);
  return {
    cacheName,
    title: route.meta.title ?? cacheName,
    ...(tabKey !== undefined ? { tabKey } : {}),
    affix: route.meta.affix === true,
    hidden: route.meta.hideTab === true,
  };
}

function isFilledString(value: unknown): boolean {
  return typeof value === 'string' && value.length > 0;
}

function isOptionalString(value: unknown): boolean {
  return value === undefined || typeof value === 'string';
}

export function isTabRecordShape(value: unknown): value is TabRecord {
  if (value == null || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return (
    isFilledString(record.fullPath) &&
    isFilledString(record.cacheName) &&
    isFilledString(record.title) &&
    typeof record.affix === 'boolean' &&
    isOptionalString(record.tabKey) &&
    isOptionalString(record.entity)
  );
}

export function pinnedPrefixLength(tabs: readonly TabRecord[]): number {
  let count = 0;
  while (count < tabs.length && tabs[count]?.affix) count += 1;
  return count;
}

export function pinnedFirst(tabs: readonly TabRecord[]): TabRecord[] {
  const pinned: TabRecord[] = [];
  const regular: TabRecord[] = [];
  for (const tab of tabs) {
    if (tab.affix) pinned.push(tab);
    else regular.push(tab);
  }
  return [...pinned, ...regular];
}
