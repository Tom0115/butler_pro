<script setup lang="ts">
import zhCN from 'antdv-next/locale/zh_CN';
import { themeConfig } from '@/styles/antdv';
</script>

<template>
  <a-config-provider
    :theme="themeConfig"
    :locale="zhCN"
  >
    <router-view />
  </a-config-provider>
</template>
