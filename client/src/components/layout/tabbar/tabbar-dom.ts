import { tabIdentityOf, type TabRecord } from '@/stores/tabbar';

export const TAB_ITEM_ATTR = 'data-tab-item';
export const TAB_IDENTITY_ATTR = 'data-tab-identity';
export const TAB_AFFIX_ATTR = 'data-tab-affix';
export const TAB_ACTIVE_ATTR = 'data-active';

export const TAB_ATTR_TRUE = 'true';
export const TAB_ATTR_FALSE = 'false';

export const TAB_CLOSE_CLASS = 'tab-close';
export const TAB_GHOST_CLASS = 'tab-ghost';
export const TAB_FALLBACK_CLASS = 'tab-drag-fallback';

export const TAB_ITEM_SELECTOR = `[${TAB_ITEM_ATTR}="${TAB_ATTR_TRUE}"]`;
export const TAB_ACTIVE_SELECTOR = `${TAB_ITEM_SELECTOR}[${TAB_ACTIVE_ATTR}="${TAB_ATTR_TRUE}"]`;
export const TAB_DRAGGABLE_SELECTOR = `${TAB_ITEM_SELECTOR}:not([${TAB_AFFIX_ATTR}="${TAB_ATTR_TRUE}"])`;
export const TAB_CLOSE_FILTER_SELECTOR = `.${TAB_CLOSE_CLASS}`;

export const TABBAR_SHADOW_MARGIN_VAR = '--tabbar-shadow-size';

export function tabElementAttrs(tab: TabRecord, active: boolean): Record<string, string> {
  return {
    [TAB_ITEM_ATTR]: TAB_ATTR_TRUE,
    [TAB_IDENTITY_ATTR]: tabIdentityOf(tab),
    [TAB_AFFIX_ATTR]: tab.affix ? TAB_ATTR_TRUE : TAB_ATTR_FALSE,
    [TAB_ACTIVE_ATTR]: active ? TAB_ATTR_TRUE : TAB_ATTR_FALSE,
  };
}

export function isTabItemElement(value: unknown): value is HTMLElement {
  return value instanceof HTMLElement && value.dataset.tabItem === TAB_ATTR_TRUE;
}

export function isTabAffixElement(value: unknown): boolean {
  return value instanceof HTMLElement && value.dataset.tabAffix === TAB_ATTR_TRUE;
}

export function isTabGhostElement(value: HTMLElement): boolean {
  return value.classList.contains(TAB_GHOST_CLASS);
}

export function tabIdentityOfElement(value: HTMLElement): string {
  return value.dataset.tabIdentity ?? '';
}
