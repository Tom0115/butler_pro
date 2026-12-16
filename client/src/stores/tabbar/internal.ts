import type { TabRecord } from './model';
import type { ClosePlanReady, RefreshPlanReady, TabPlanContext } from './plan';

export type ReloadStatus = 'reloaded' | 'stale' | 'missing';

export interface CloseExecution {
  readonly status: 'closed' | 'stale' | 'unchanged';
  readonly closed: readonly TabRecord[];
  readonly jumpTo: TabRecord | null;
}

export interface TabbarInternal {
  readContext(): TabPlanContext;
  close(plan: ClosePlanReady): CloseExecution;
  beginRefresh(identity: string): boolean;
  endRefresh(identity: string): void;
  reload(plan: RefreshPlanReady): Promise<ReloadStatus>;
}

export const TABBAR_INTERNAL = Symbol('tabbar-internal');

type InternalHost = { [TABBAR_INTERNAL]?: TabbarInternal };

export function tabbarInternalOf(store: object): TabbarInternal {
  const internal = (store as InternalHost)[TABBAR_INTERNAL];
  if (!internal) throw new Error('tabbar internal runtime unavailable');
  return internal;
}
