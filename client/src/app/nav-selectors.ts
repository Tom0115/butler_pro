import type { NavBadgeCounts, NavPage } from './nav-types';
import { ROUTE_DEFS } from './route-defs';

export function pageTitle(page: NavPage): string {
  return ROUTE_DEFS[page.route].title;
}

export function badgeCountOf(page: NavPage, counts: NavBadgeCounts): number | undefined {
  if (!page.badge) return undefined;
  const count = counts[page.badge];
  return count != null && count > 0 ? count : undefined;
}
