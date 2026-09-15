<script setup lang="ts">
import { NConfigProvider, dateZhCN, zhCN, type GlobalThemeOverrides } from 'naive-ui';
import AppErrorBoundary from './components/layout/AppErrorBoundary.vue';
defineOptions({ name: 'App' });

// 主色对齐原 React 版（antd #1677ff 系），全局 CSS 中侧边栏/悬浮卡片的硬编码蓝与之同源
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
