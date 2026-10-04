<script setup lang="ts">
import { NConfigProvider, dateZhCN, zhCN, type GlobalThemeOverrides } from 'naive-ui';
import AppErrorBoundary from './components/layout/AppErrorBoundary.vue';
defineOptions({ name: 'App' });

// shadcn zinc 主题（2026-10-04 换皮；同日用户评审近黑后主色改蓝 accent）：zinc 中性骨架不变，
// 主色 = 交互 accent（blue-600 系，负责"可点/选中"辨识）、错误 red-600 系，边框/文字三档/圆角/
// 阴影全量覆盖 naive 默认。CSS 侧同源 token 在 index.css @theme（--color-primary/--color-error），
// 改色须两处同步
const themeOverrides: GlobalThemeOverrides = {
  common: {
    primaryColor: '#2563eb',
    primaryColorHover: '#3b82f6',
    primaryColorPressed: '#1d4ed8',
    primaryColorSuppl: '#3b82f6',
    errorColor: '#dc2626',
    errorColorHover: '#ef4444',
    errorColorPressed: '#b91c1c',
    errorColorSuppl: '#ef4444',
    borderRadius: '6px',
    borderRadiusSmall: '4px',
    borderColor: '#e4e4e7',
    dividerColor: '#f4f4f5',
    bodyColor: '#ffffff',
    cardColor: '#ffffff',
    modalColor: '#ffffff',
    popoverColor: '#ffffff',
    tableColor: '#ffffff',
    tableHeaderColor: '#fafafa',
    textColorBase: '#09090b',
    textColor1: '#09090b',
    textColor2: '#3f3f46',
    textColor3: '#a1a1aa',
    placeholderColor: '#a1a1aa',
    iconColor: '#71717a',
    iconColorHover: '#18181b',
    iconColorPressed: '#09090b',
    iconColorDisabled: '#d4d4d8',
    fontFamily:
      "'Inter Variable', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif",
    boxShadow1: '0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)',
    boxShadow2: '0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)',
    boxShadow3: '0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)',
  },
  Card: { borderRadius: '10px' },
  Dialog: { borderRadius: '10px' },
  Modal: { borderRadius: '10px' },
  Tag: { borderRadius: '6px' },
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
