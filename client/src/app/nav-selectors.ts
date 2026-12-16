import type { NavBadgeCounts, NavEntry, NavPage } from './nav-types';
import { ROUTE_DEFS } from './route-defs';

export function entryPages(entry: NavEntry): readonly NavPage[] {
  if (entry.kind === 'direct') return [];
  return entry.kind === 'leaf' ? [entry.page] : entry.sections.flatMap((section) => section.pages);
}

export function pageKeyOf(page: NavPage): string {
  return page.kind === 'live' ? page.route : page.key;
}

export function pageTitle(page: NavPage): string {
  return page.kind === 'live' ? ROUTE_DEFS[page.route].title : page.label;
}

export function badgeCountOf(page: NavPage, counts: NavBadgeCounts): number | undefined {
  if (!page.badge) return undefined;
  const count = counts[page.badge];
  return count != null && count > 0 ? count : undefined;
}

export function findEntryKeyByRoute(entries: readonly NavEntry[], routeKey: string): string | null {
  for (const entry of entries) {
    if (entry.kind === 'direct') {
      if (entry.route === routeKey) return entry.key;
      continue;
    }
    const hit = entryPages(entry).some((page) => page.kind === 'live' && page.route === routeKey);
    if (hit) return entry.key;
  }
  return null;
}
