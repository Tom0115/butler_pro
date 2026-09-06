import { computed } from 'vue';
import { useAuthStore } from '../store/auth';

/**
 * 权限消费统一入口（9.4）：
 * has('product.cost') 判断当前用户是否拥有权限码，
 * 按钮级/列级显隐统一走它，不散写 role 判断。
 */
export function usePermission() {
  const store = useAuthStore();
  const permissions = computed(() => store.user?.permissions ?? []);
  return {
    permissions,
    has: (code: string) => permissions.value.includes(code),
  };
}
