<template>
  <div class="p-4">
    <div class="rounded-container border border-divider bg-surface p-5">
      <h1 class="text-20 font-semibold text-strong">
        {{ title }}
      </h1>
      <p class="mt-2 text-13 text-secondary">
        页面建设中
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';

defineOptions({ name: 'PlaceholderPage' });

const route = useRoute();
const title = computed(() => String(route.meta.title ?? ''));
</script>
