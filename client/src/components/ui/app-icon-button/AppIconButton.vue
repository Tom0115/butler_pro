<template>
  <button
    type="button"
    class="flex h-8 w-8 shrink-0 items-center justify-center rounded-chip text-16 text-icon-secondary transition-colors cursor-pointer hover:bg-surface-veil-hover hover:text-icon-strong active:bg-surface-veil-pressed disabled:text-icon-disabled"
    :disabled="disabled"
    :aria-label="label"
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
