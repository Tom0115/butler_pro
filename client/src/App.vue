<script setup lang="ts">
import { NConfigProvider, dateZhCN, zhCN, type GlobalThemeOverrides } from 'naive-ui';
import AppErrorBoundary from './components/layout/AppErrorBoundary.vue';
defineOptions({ name: 'App' });

// 主色对齐原 React 版（antd #1677ff 系）；CSS 侧同源 token 为 index.css @theme 的 --color-primary
// （EntryTable 等组件样式经它取色；侧边栏/悬浮卡片仍是同色硬编码），改主色须两处同步
const themeOverrides: GlobalThemeOverrides = {
  common: {
    primaryColor: '#1677ff',
    primaryColorHover: '#4096ff',
    primaryColorPressed: '#0958d9',
    primaryColorSuppl: '#4096ff',
  },
};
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
