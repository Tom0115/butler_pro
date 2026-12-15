<template>
  <button
    type="button"
    class="flex h-8 w-8 shrink-0 items-center justify-center rounded-chip text-16 text-secondary transition-colors hover:bg-surface-hover hover:text-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:text-disabled"
    :disabled="disabled"
    :aria-label="label"
    :title="label"
  >
    <app-icon :name="name" />
  </button>
</template>

<script setup lang="ts">
import AppIcon from '@/components/ui/app-icon/AppIcon.vue';
import type { IconName } from '@/components/ui/app-icon/icons';

defineProps<{
  name: IconName;
  label: string;
  disabled?: boolean;
}>();
</script>
