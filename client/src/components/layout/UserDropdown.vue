<script setup lang="ts">
import { NDropdown } from 'naive-ui';
import { useAuthStore } from '@/store/auth';
import AppIcon from '@/components/app-icon/AppIcon.vue';
defineOptions({ name: 'UserDropdown' });

/** 顶栏用户下拉：修改密码 / 退出登录（清登录态跳登录页） */
const router = useRouter();
const store = useAuthStore();
const user = computed(() => store.user);

const options = [
  { key: 'change-password', icon: () => h(AppIcon, { name: 'key-round', size: 14 }), label: '修改密码' },
  { type: 'divider' as const, key: 'divider' },
  { key: 'logout', icon: () => h(AppIcon, { name: 'log-out', size: 14 }), label: '退出登录' },
];

function onClick(key: string) {
  if (key === 'logout') {
    store.clear();
    void router.replace('/login');
    return;
  }
  if (key === 'change-password') void router.push('/change-password');
}
</script>

<template>
  <n-dropdown
    :options="options"
    @select="onClick"
  >
    <span style="cursor: pointer; display: inline-flex; align-items: center; gap: 6px">
      <app-icon
        name="user"
        :size="14"
      /> {{ user?.name ?? '未登录' }}
      <app-icon
        name="chevron-down"
        :size="12"
      />
    </span>
  </n-dropdown>
</template>
