import type { CloseJumpPolicy } from './actions';
import {
  discardTargetOf,
  findTabByIdentity,
  isClosable,
  normalizeTabKey,
  tabIdentityOf,
  type TabDiscardTarget,
  type TabRecord,
  type TabRouteInput,
} from './model';

export interface TabPlanContext {
  readonly tabs: readonly TabRecord[];
}

export interface ClosePlanReady {
  readonly kind: 'ready';
  readonly identities: readonly string[];
  readonly targets: readonly TabDiscardTarget[];
  readonly jumpPolicy: CloseJumpPolicy;
}

export type ClosePlan = ClosePlanReady | { readonly kind: 'missing' | 'unclosable' | 'empty' };

export interface RefreshPlanReady {
  readonly kind: 'ready';
  readonly identity: string;
  readonly fullPath: string;
  readonly target: TabDiscardTarget;
}

export type RefreshPlan = RefreshPlanReady | { readonly kind: 'missing' };

export type ClosePlanStatus = 'current' | 'stale';

export type RefreshPlanStatus = 'current' | 'stale' | 'missing';

function readyClose(
  closing: readonly TabRecord[],
  jumpPolicy: CloseJumpPolicy,
): ClosePlanReady {
  return {
    kind: 'ready',
    identities: closing.map(tabIdentityOf),
    targets: closing.map(discardTargetOf),
    jumpPolicy,
  };
}

export function planCloseTab(context: TabPlanContext, identity: string): ClosePlan {
  const target = findTabByIdentity(context.tabs, identity);
  if (!target) return { kind: 'missing' };
  if (!isClosable(target)) return { kind: 'unclosable' };
  return readyClose([target], { kind: 'mru' });
}

export function planCloseOthers(context: TabPlanContext, identity: string): ClosePlan {
  const target = findTabByIdentity(context.tabs, identity);
  if (!target) return { kind: 'missing' };
  const closing = context.tabs.filter((tab) => tab !== target && isClosable(tab));
  if (closing.length === 0) return { kind: 'empty' };
  return readyClose(closing, { kind: 'prefer', identity: tabIdentityOf(target) });
}

export function planCloseAll(context: TabPlanContext): ClosePlan {
  const closing = context.tabs.filter(isClosable);
  if (closing.length === 0) return { kind: 'empty' };
  return readyClose(closing, { kind: 'first' });
}

export function planRefresh(context: TabPlanContext, identity: string): RefreshPlan {
  const target = findTabByIdentity(context.tabs, identity);
  if (!target) return { kind: 'missing' };
  return {
    kind: 'ready',
    identity: tabIdentityOf(target),
    fullPath: target.fullPath,
    target: discardTargetOf(target),
  };
}

export function closePlanStatus(context: TabPlanContext, plan: ClosePlanReady): ClosePlanStatus {
  const intact = plan.identities.every((identity) => {
    const tab = findTabByIdentity(context.tabs, identity);
    return tab !== undefined && isClosable(tab);
  });
  return intact ? 'current' : 'stale';
}

export function refreshPlanStatus(context: TabPlanContext, plan: RefreshPlanReady): RefreshPlanStatus {
  const current = findTabByIdentity(context.tabs, plan.identity);
  if (!current) return 'missing';
  return current.fullPath === plan.fullPath ? 'current' : 'stale';
}

export function tabReplacementTargetOf(
  route: TabRouteInput,
  tabs: readonly TabRecord[],
): TabDiscardTarget | null {
  const tabKey = normalizeTabKey(route.meta.tabKey);
  if (!tabKey) return null;
  const existing = tabs.find((tab) => tab.tabKey === tabKey);
  if (!existing || existing.fullPath === route.fullPath) return null;
  return discardTargetOf(existing);
}
