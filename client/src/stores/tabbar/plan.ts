import type { CloseJumpPolicy } from './actions';
import {
  discardTargetOf,
  findTabByIdentity,
  isClosable,
  tabIdentityOf,
  type TabDiscardTarget,
  type TabRecord,
} from './model';

export interface TabPlanContext {
  readonly tabs: readonly TabRecord[];
  readonly revision: number;
}

export interface ClosePlanReady {
  readonly kind: 'ready';
  readonly revision: number;
  readonly fullPaths: readonly string[];
  readonly targets: readonly TabDiscardTarget[];
  readonly jumpPolicy: CloseJumpPolicy;
}

export type ClosePlan = ClosePlanReady | { readonly kind: 'missing' | 'unclosable' | 'empty' };

export interface RefreshPlanReady {
  readonly kind: 'ready';
  readonly revision: number;
  readonly identity: string;
  readonly fullPath: string;
  readonly target: TabDiscardTarget;
}

export type RefreshPlan = RefreshPlanReady | { readonly kind: 'missing' };

export type RefreshPlanStatus = 'current' | 'stale' | 'missing';

function readyClose(
  context: TabPlanContext,
  closing: readonly TabRecord[],
  jumpPolicy: CloseJumpPolicy,
): ClosePlanReady {
  return {
    kind: 'ready',
    revision: context.revision,
    fullPaths: closing.map((tab) => tab.fullPath),
    targets: closing.map(discardTargetOf),
    jumpPolicy,
  };
}

export function planCloseTab(context: TabPlanContext, identity: string): ClosePlan {
  const target = findTabByIdentity(context.tabs, identity);
  if (!target) return { kind: 'missing' };
  if (!isClosable(target)) return { kind: 'unclosable' };
  return readyClose(context, [target], { kind: 'mru' });
}

export function planCloseOthers(context: TabPlanContext, identity: string): ClosePlan {
  const target = findTabByIdentity(context.tabs, identity);
  if (!target) return { kind: 'missing' };
  const closing = context.tabs.filter((tab) => tab !== target && isClosable(tab));
  if (closing.length === 0) return { kind: 'empty' };
  return readyClose(context, closing, { kind: 'prefer', fullPath: target.fullPath });
}

export function planCloseAll(context: TabPlanContext): ClosePlan {
  const closing = context.tabs.filter(isClosable);
  if (closing.length === 0) return { kind: 'empty' };
  return readyClose(context, closing, { kind: 'first' });
}

export function planRefresh(context: TabPlanContext, identity: string): RefreshPlan {
  const target = findTabByIdentity(context.tabs, identity);
  if (!target) return { kind: 'missing' };
  return {
    kind: 'ready',
    revision: context.revision,
    identity: tabIdentityOf(target),
    fullPath: target.fullPath,
    target: discardTargetOf(target),
  };
}

export function refreshPlanStatus(context: TabPlanContext, plan: RefreshPlanReady): RefreshPlanStatus {
  const current = findTabByIdentity(context.tabs, plan.identity);
  if (!current) return 'missing';
  if (context.revision !== plan.revision || current.fullPath !== plan.fullPath) return 'stale';
  return 'current';
}
