import { onScopeDispose } from 'vue';
import type { TabDiscardTarget } from '../../stores/tabbar/model';

export type TabDirtyGetter = () => boolean;

interface TabGuardEntry {
  readonly isDirty: TabDirtyGetter;
}

const guards = new Map<string, TabGuardEntry>();

export function registerTabGuard(identity: string, isDirty: TabDirtyGetter): void {
  const entry: TabGuardEntry = { isDirty };
  guards.set(identity, entry);
  onScopeDispose(() => {
    if (guards.get(identity) === entry) guards.delete(identity);
  });
}

export function unregisterTabGuards(identities: readonly string[]): void {
  for (const identity of identities) guards.delete(identity);
}

export function isTabDirty(identity: string): boolean {
  const entry = guards.get(identity);
  return entry ? Boolean(entry.isDirty()) : false;
}

export function dirtyTabTargets(targets: readonly TabDiscardTarget[]): TabDiscardTarget[] {
  const seen = new Set<string>();
  const dirty: TabDiscardTarget[] = [];
  for (const target of targets) {
    if (seen.has(target.identity)) continue;
    seen.add(target.identity);
    if (isTabDirty(target.identity)) dirty.push(target);
  }
  return dirty;
}

export function hasDirtyTabGuard(): boolean {
  for (const entry of guards.values()) {
    if (entry.isDirty()) return true;
  }
  return false;
}
