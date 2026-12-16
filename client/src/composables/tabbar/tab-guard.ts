import { onScopeDispose } from 'vue';

const guards = new Map<string, () => Promise<boolean>>();

export function registerTabGuard(key: string, check: () => Promise<boolean>): void {
  guards.set(key, check);
  onScopeDispose(() => {
    if (guards.get(key) === check) guards.delete(key);
  });
}

export function tabGuardOf(key: string): (() => Promise<boolean>) | undefined {
  return guards.get(key);
}

export function tabGuardKeyOf(tabKey: string | undefined, fullPath: string): string {
  return tabKey ?? fullPath;
}

export interface TabGuardTarget {
  fullPath: string;
  tabKey?: string;
}

export async function confirmTabCloseBatch(targets: readonly TabGuardTarget[]): Promise<boolean> {
  for (const target of targets) {
    const check = tabGuardOf(tabGuardKeyOf(target.tabKey, target.fullPath));
    if (check && !(await check())) return false;
  }
  return true;
}
