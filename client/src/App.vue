<template>
  <n-config-provider v-bind="naiveProviderProps">
    <n-global-style />
    <n-message-provider>
      <n-dialog-provider>
        <n-notification-provider>
          <router-view />
        </n-notification-provider>
      </n-dialog-provider>
    </n-message-provider>
  </n-config-provider>
</template>

<script setup lang="ts">
import { naiveProviderProps } from './styles/adapters/naive/provider-props';

defineOptions({ name: 'App' });
</script>
