import type { TabbarInternal } from './internal';
import { tabIdentityOf, type TabDiscardTarget, type TabRecord } from './model';
import {
  closePlanStatus,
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

export type TabbarCommandErrorOrigin = 'confirm' | 'navigate' | 'refresh';

export interface TabbarCommandsDeps {
  store: TabbarInternal;
  navigate: (fullPath: string) => Promise<boolean>;
  confirmDiscard: (targets: readonly TabDiscardTarget[]) => Promise<boolean>;
  releaseGuards: (identities: readonly string[]) => void;
  onError?: (origin: TabbarCommandErrorOrigin, error: unknown) => void;
}

export interface TabbarCommands {
  closeTab(identity: string): Promise<TabbarCommandResult>;
  closeOthers(identity: string): Promise<TabbarCommandResult>;
  closeAll(): Promise<TabbarCommandResult>;
  refreshTab(identity: string): Promise<TabbarCommandResult>;
}

function defaultOnError(origin: TabbarCommandErrorOrigin, error: unknown): void {
  console.error(`[tabbar:${origin}]`, error);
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

export function createTabbarCommands(deps: TabbarCommandsDeps): TabbarCommands {
  const reportError = deps.onError ?? defaultOnError;
  let inFlight = false;

  async function runExclusive(run: () => Promise<TabbarCommandResult>): Promise<TabbarCommandResult> {
    if (inFlight) return failure('busy');
    inFlight = true;
    try {
      return await run();
    } finally {
      inFlight = false;
    }
  }

  async function confirmSafely(targets: readonly TabDiscardTarget[]): Promise<boolean> {
    try {
      return await deps.confirmDiscard(targets);
    } catch (error) {
      reportError('confirm', error);
      return false;
    }
  }

  async function navigateSafely(fullPath: string): Promise<boolean> {
    try {
      return await deps.navigate(fullPath);
    } catch (error) {
      reportError('navigate', error);
      return false;
    }
  }

  async function commitClose(plan: ClosePlan): Promise<TabbarCommandResult> {
    if (plan.kind !== 'ready') return failure(plan.kind);
    if (!(await confirmSafely(plan.targets))) return failure('cancelled');
    if (closePlanStatus(deps.store.readContext(), plan) !== 'current') return failure('stale');
    const execution = deps.store.close(plan);
    if (execution.status === 'stale') return failure('stale');
    if (execution.jumpTo && !(await navigateSafely(execution.jumpTo.fullPath))) {
      deps.store.restoreTabs(execution.closed);
      return failure('navigation-failed', execution.closed);
    }
    deps.releaseGuards(execution.closed.map(tabIdentityOf));
    return success(execution.closed);
  }

  async function closeTab(identity: string): Promise<TabbarCommandResult> {
    return runExclusive(() => commitClose(planCloseTab(deps.store.readContext(), identity)));
  }

  async function closeOthers(identity: string): Promise<TabbarCommandResult> {
    return runExclusive(() => commitClose(planCloseOthers(deps.store.readContext(), identity)));
  }

  async function closeAll(): Promise<TabbarCommandResult> {
    return runExclusive(() => commitClose(planCloseAll(deps.store.readContext())));
  }

  async function refreshTab(identity: string): Promise<TabbarCommandResult> {
    return runExclusive(async () => {
      const claim = deps.store.beginRefresh(identity);
      if (!claim) return failure('busy');
      try {
        const plan = planRefresh(deps.store.readContext(), identity);
        if (plan.kind !== 'ready') return failure(plan.kind);
        if (!(await confirmSafely([plan.target]))) return failure('cancelled');
        const verdict = refreshPlanStatus(deps.store.readContext(), plan);
        if (verdict !== 'current') return failure(verdict);
        deps.releaseGuards([plan.identity]);
        const reloaded = await claim.commit(plan);
        if (reloaded === 'missing') return failure('missing');
        if (reloaded === 'stale') return failure('stale');
        return success();
      } catch (error) {
        reportError('refresh', error);
        return failure('refresh-failed');
      } finally {
        claim.cancel();
      }
    });
  }

  return {
    closeTab,
    closeOthers,
    closeAll,
    refreshTab,
  };
}
