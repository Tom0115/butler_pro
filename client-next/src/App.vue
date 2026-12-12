<script setup lang="ts">
import { ConfigProvider } from 'antdv-next';
import zhCN from 'antdv-next/locale/zh_CN';
import { themeConfig } from '@/styles/antdv';
</script>

<template>
  <config-provider
    :theme="themeConfig"
    :locale="zhCN"
  >
    <router-view />
  </config-provider>
</template>
