import { ref } from 'vue';
import { defineStore } from 'pinia';
import type { UserInfo } from '@butler/api-contracts';

/** 登录态持久化（localStorage，key butler-auth） */
export const useAuthStore = defineStore(
  'butler-auth',
  () => {
    const token = ref<string | null>(null);
    const user = ref<UserInfo | null>(null);

    function setAuth(t: string, u: UserInfo) {
      token.value = t;
      user.value = u;
    }
    function setUser(u: UserInfo) {
      user.value = u;
    }
    function clear() {
      token.value = null;
      user.value = null;
    }

    return { token, user, setAuth, setUser, clear };
  },
  { persist: true },
);

/** 非 Vue 组件模块（axios 拦截器）直接读登录态用；请求期调用，此时 pinia 已安装 */
export function getAuthSnapshot() {
  const s = useAuthStore();
  return { token: s.token, user: s.user };
}
