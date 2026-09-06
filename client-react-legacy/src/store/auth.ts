import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { UserInfo } from '@butler/api-contracts';

interface AuthState {
  token: string | null;
  user: UserInfo | null;
  setAuth: (token: string, user: UserInfo) => void;
  setUser: (user: UserInfo) => void;
  clear: () => void;
}

/** 登录态持久化（localStorage，key butler-auth） */
export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      token: null,
      user: null,
      setAuth: (token, user) => set({ token, user }),
      setUser: (user) => set({ user }),
      clear: () => set({ token: null, user: null }),
    }),
    { name: 'butler-auth' },
  ),
);

/** 非 React 模块（拦截器）直接读登录态用 */
export function getAuthSnapshot() {
  return useAuthStore.getState();
}
