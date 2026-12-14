<template>
  <n-icon
    v-if="resolved"
    :component="resolved"
    aria-hidden="true"
    :class="{ 'app-icon--spin': spin }"
  />
</template>

<script lang="ts">
const warnedNames = new Set<string>();
</script>

<script setup lang="ts">
import type { Component } from 'vue';
import { iconRegistry, type IconName } from './icons';

const props = defineProps<{
  name: IconName;
  spin?: boolean;
}>();

const resolved = computed<Component | undefined>(() => iconRegistry[props.name]);

watchEffect(() => {
  if (resolved.value) return;
  const validList = Object.keys(iconRegistry).join(' / ');
  if (import.meta.env.DEV) {
    console.error(`[app-icon] 未知图标名 "${props.name}"，可用：${validList}`);
    return;
  }
  if (warnedNames.has(props.name)) return;
  warnedNames.add(props.name);
  console.warn(`[app-icon] 未知图标名 "${props.name}"，可用：${validList}`);
});
</script>

<style scoped>
.app-icon--spin {
  animation: app-icon-spin 1s linear infinite;
}

@media (prefers-reduced-motion: reduce) {
  .app-icon--spin {
    animation: none;
  }
}

@keyframes app-icon-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
