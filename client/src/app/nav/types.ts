import type { IconName } from '../../components/ui/app-icon/icons';
import type { NavActionId } from './actions';
import type { NavRouteName } from '../route-manifest';

export const NAV_BADGE_TOKENS = ['stock-alert'] as const;

export type NavBadgeToken = (typeof NAV_BADGE_TOKENS)[number];

export function isNavBadgeToken(value: unknown): value is NavBadgeToken {
  return typeof value === 'string' && (NAV_BADGE_TOKENS as readonly string[]).includes(value);
}

export type NavBadgeCounts = Partial<Record<NavBadgeToken, number>>;

export interface NavPage {
  route: NavRouteName;
  badge?: NavBadgeToken;
  quickAdd?: NavActionId;
}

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
  route: NavRouteName;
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
