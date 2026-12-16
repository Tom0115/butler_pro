import type { TabbarInternal } from './internal';
import { tabIdentityOf, type TabDiscardTarget, type TabRecord } from './model';
import {
  planCloseAll,
  planCloseOthers,
  planCloseTab,
  planRefresh,
  refreshPlanStatus,
  type ClosePlan,
} from './plan';

export type TabbarCommandFailureReason =
  | 'cancelled'
  | 'busy'
  | 'missing'
  | 'unclosable'
  | 'empty'
  | 'stale'
  | 'navigation-failed'
  | 'refresh-failed';

export interface TabbarCommandSuccess {
  readonly ok: true;
  readonly closed: readonly TabRecord[];
}

export interface TabbarCommandFailure {
  readonly ok: false;
  readonly reason: TabbarCommandFailureReason;
  readonly closed: readonly TabRecord[];
}

export type TabbarCommandResult = TabbarCommandSuccess | TabbarCommandFailure;

export interface TabbarCommandsDeps {
  store: TabbarInternal;
  navigate: (fullPath: string) => Promise<boolean>;
  confirmDiscard: (targets: readonly TabDiscardTarget[]) => Promise<boolean>;
  releaseGuards: (identities: readonly string[]) => void;
}

export interface TabbarCommands {
  closeTab(identity: string): Promise<TabbarCommandResult>;
  closeOthers(identity: string): Promise<TabbarCommandResult>;
  closeAll(): Promise<TabbarCommandResult>;
  refreshTab(identity: string): Promise<TabbarCommandResult>;
}

function success(closed: readonly TabRecord[] = []): TabbarCommandSuccess {
  return { ok: true, closed };
}

function failure(
  reason: TabbarCommandFailureReason,
  closed: readonly TabRecord[] = [],
): TabbarCommandFailure {
  return { ok: false, reason, closed };
}

async function confirmSafely(
  deps: TabbarCommandsDeps,
  targets: readonly TabDiscardTarget[],
): Promise<boolean> {
  try {
    return await deps.confirmDiscard(targets);
  } catch {
    return false;
  }
}

async function navigateSafely(deps: TabbarCommandsDeps, fullPath: string): Promise<boolean> {
  try {
    return await deps.navigate(fullPath);
  } catch {
    return false;
  }
}

export function createTabbarCommands(deps: TabbarCommandsDeps): TabbarCommands {
  async function commitClose(plan: ClosePlan): Promise<TabbarCommandResult> {
    if (plan.kind !== 'ready') return failure(plan.kind);
    if (!(await confirmSafely(deps, plan.targets))) return failure('cancelled');
    const execution = deps.store.close(plan);
    if (execution.status === 'stale') return failure('stale');
    if (execution.status === 'unchanged') return failure('empty');
    deps.releaseGuards(execution.closed.map(tabIdentityOf));
    if (execution.jumpTo && !(await navigateSafely(deps, execution.jumpTo.fullPath))) {
      return failure('navigation-failed', execution.closed);
    }
    return success(execution.closed);
  }

  async function closeTab(identity: string): Promise<TabbarCommandResult> {
    return await commitClose(planCloseTab(deps.store.readContext(), identity));
  }

  async function closeOthers(identity: string): Promise<TabbarCommandResult> {
    return await commitClose(planCloseOthers(deps.store.readContext(), identity));
  }

  async function closeAll(): Promise<TabbarCommandResult> {
    return await commitClose(planCloseAll(deps.store.readContext()));
  }

  async function refreshTab(identity: string): Promise<TabbarCommandResult> {
    if (!deps.store.beginRefresh(identity)) return failure('busy');
    try {
      const plan = planRefresh(deps.store.readContext(), identity);
      if (plan.kind !== 'ready') return failure(plan.kind);
      if (!(await confirmSafely(deps, [plan.target]))) return failure('cancelled');
      const verdict = refreshPlanStatus(deps.store.readContext(), plan);
      if (verdict === 'missing') return failure('missing');
      if (verdict === 'stale') return failure('stale');
      deps.releaseGuards([plan.identity]);
      const reloaded = await deps.store.reload(plan);
      if (reloaded === 'missing') return failure('missing');
      if (reloaded === 'stale') return failure('stale');
      return success();
    } catch {
      return failure('refresh-failed');
    } finally {
      deps.store.endRefresh(identity);
    }
  }

  return {
    closeTab,
    closeOthers,
    closeAll,
    refreshTab,
  };
}
