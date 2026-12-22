import { queryClient } from '@/query/client';
import { useAuthStore } from '@/stores/auth';
import { useTabbarStore } from '@/stores/tabbar';
import { TABBAR_STORAGE_KEY } from '@/stores/tabbar/persistence';

export interface SessionEndOptions {
  clearTabbar?: boolean;
}

function clearTabbarStorage(): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(TABBAR_STORAGE_KEY);
  } catch {
    return;
  }
}

export function clearSessionState(options: SessionEndOptions = {}): void {
  useAuthStore().clear();
  queryClient.clear();
  if (options.clearTabbar === true) {
    useTabbarStore().reset();
    clearTabbarStorage();
  }
}
