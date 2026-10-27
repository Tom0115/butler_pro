<script setup lang="ts">
import { NConfigProvider, dateZhCN, zhCN } from 'naive-ui';
import AppErrorBoundary from './components/layout/AppErrorBoundary.vue';
import { buildNaiveThemeOverrides } from './styles/naive-theme';
import { useAuthStore } from './store/auth';
import { useTabbarStore } from './store/tabbar';
import { authApi } from './api/auth';
defineOptions({ name: 'App' });

// zinc 中性骨架 + blue-600 交互 accent（2026-10-04 定稿）。覆盖面与取值单源在
// styles/tokens/（naive-theme.ts 组装 themeOverrides、theme-vars.css 生成 :root
// 值集），改色只改 tokens 一处
const themeOverrides = buildNaiveThemeOverrides();

// 启动期校正持久化页签（2026-10-27）：localStorage 里的签存着建签时的 cacheName，
// 页面改名后老签指向不存在的组件名 → 页面能开但永不保活且零报错（坑 126 的
// "写进用户设备"那一类）。这里在首次渲染前按当前路由表重算一遍，KeepAlive 首屏
// 的 :include 就是校正后的集合。必须在 App setup 内同步执行（早于 AppLayout 渲染）
const router = useRouter();
useTabbarStore().reconcileTabs(router);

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
