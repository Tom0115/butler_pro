import type { NavBadgeCounts, NavPage } from './nav-types';
import { ROUTE_DEFS } from './route-defs';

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
