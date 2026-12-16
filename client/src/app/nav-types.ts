import type { IconName } from '../components/ui/app-icon/icons';
import type { NavActionId } from './nav-actions';
import type { RouteKey } from './route-defs';

export const NAV_BADGE_TOKENS = ['stock-alert'] as const;

export type NavBadgeToken = (typeof NAV_BADGE_TOKENS)[number];

export type NavBadgeCounts = Partial<Record<NavBadgeToken, number>>;

export interface NavPageLive {
  kind: 'live';
  route: RouteKey;
  badge?: NavBadgeToken;
  quickAdd?: NavActionId;
}

export interface NavPageReserved {
  kind: 'reserved';
  key: string;
  label: string;
  badge?: NavBadgeToken;
}

export type NavPage = NavPageLive | NavPageReserved;

export interface NavSection {
  key: string;
  title: string;
  pages: readonly [NavPage, ...NavPage[]];
}

export interface NavEntryBase {
  key: string;
  label: string;
  icon: IconName;
}

export interface NavEntryDirect extends NavEntryBase {
  kind: 'direct';
  route: RouteKey;
}

export interface NavEntryLeaf extends NavEntryBase {
  kind: 'leaf';
  page: NavPage;
}

export interface NavEntryGroup extends NavEntryBase {
  kind: 'group';
  sections: readonly [NavSection, ...NavSection[]];
}

export type NavEntry = NavEntryDirect | NavEntryLeaf | NavEntryGroup;
export type NavEntryPanel = NavEntryLeaf | NavEntryGroup;
