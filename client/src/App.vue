<script setup lang="ts">
import { NConfigProvider, dateZhCN, zhCN } from 'naive-ui';
import AppErrorBoundary from './components/layout/AppErrorBoundary.vue';
import { buildNaiveThemeOverrides } from './styles/naive-theme';
defineOptions({ name: 'App' });

// shadcn zinc 主题 + 蓝 accent：zinc 中性骨架 + blue-600 交互 accent（2026-10-04 定稿）。
// 覆盖面与取值单源在 styles/tokens.ts（naive-theme.ts 组装、css-vars.ts 注入 :root），
// 改色只改 tokens.ts 一处
const themeOverrides = buildNaiveThemeOverrides();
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
