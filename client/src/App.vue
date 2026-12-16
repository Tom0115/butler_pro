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
import { router } from '@/app/router';
import { provideTabbarCommands } from '@/composables/tabbar/use-tabbar-commands';
import { installTabUnloadGuard } from '@/composables/tabbar/tab-unload-guard';
import { naiveProviderProps } from '@/styles/adapters/naive/provider-props';
import { useTabbarStore } from '@/stores/tabbar';

defineOptions({ name: 'App' });

useTabbarStore().init(router);
provideTabbarCommands();
installTabUnloadGuard();
</script>
