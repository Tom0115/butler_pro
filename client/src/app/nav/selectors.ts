import type { NavBadgeCounts, NavEntry, NavEntryPanel, NavPage } from './types';
import { APP_ROUTES } from '../route-manifest';

export function findEntryByKey(entries: readonly NavEntry[], key: string): NavEntry | null {
  return entries.find((entry) => entry.key === key) ?? null;
}

export function findPanelByKey(entries: readonly NavEntry[], key: string): NavEntryPanel | null {
  const entry = findEntryByKey(entries, key);
  return entry && entry.kind !== 'direct' ? entry : null;
}

export function pageTitle(page: NavPage): string {
  const def = APP_ROUTES[page.route];
  if (!def) throw new Error(`[nav-selectors] 未知路由: ${String(page.route)}`);
  return def.title;
}

export function badgeCountOf(page: NavPage, counts: NavBadgeCounts): number | undefined {
  if (!page.badge) return undefined;
  const count = counts[page.badge];
  return typeof count === 'number' && Number.isSafeInteger(count) && count > 0 ? count : undefined;
}
