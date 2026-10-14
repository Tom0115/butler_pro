<script setup lang="ts">
import { NConfigProvider, dateZhCN, zhCN } from 'naive-ui';
import AppErrorBoundary from './components/layout/AppErrorBoundary.vue';
import { buildNaiveThemeOverrides } from './styles/naive-theme';
import { useAuthStore } from './store/auth';
import { authApi } from './api/auth';
defineOptions({ name: 'App' });

// zinc 中性骨架 + blue-600 交互 accent（2026-10-04 定稿）。覆盖面与取值单源在
// styles/tokens/（naive-theme.ts 组装 themeOverrides、theme-vars.css 生成 :root
// 值集），改色只改 tokens 一处
const themeOverrides = buildNaiveThemeOverrides();

// 启动静默刷新权限快照（2026-10-13）：已登录时调 me() 重读库内角色权限——权限
// 变更（开新菜单/调角色）刷新页面即生效，无需每台设备重登（进货菜单上线即踩：
// 旧登录态快照无新码，菜单不渲染）。token 无 = 登录页跳过；401 等错误静默吞
// （登录态异常由既有拦截器与路由守卫处理）
const authStore = useAuthStore();
if (authStore.token) {
  authApi
    .me()
    .then((user) => authStore.setUser(user))
    .catch(() => {});
}
</script>

<template>
  <n-config-provider
    :locale="zhCN"
    :date-locale="dateZhCN"
    :theme-overrides="themeOverrides"
  >
    <app-error-boundary>
      <router-view />
    </app-error-boundary>
  </n-config-provider>
</template>
