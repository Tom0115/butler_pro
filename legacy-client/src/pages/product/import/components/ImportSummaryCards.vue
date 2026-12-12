<script setup lang="ts">
defineOptions({ name: 'ImportSummaryCards' });

type Tone = 'default' | 'success' | 'warning' | 'error' | 'info';

defineProps<{
  items: Array<{ label: string; value: number | string; tone?: Tone }>;
}>();

const toneClass: Record<Tone, string> = {
  default: 'text-[var(--text-color)]',
  success: 'text-[var(--success-color)]',
  warning: 'text-[var(--warning-color)]',
  error: 'text-[var(--error-color)]',
  info: 'text-[var(--info-color)]',
};
</script>

<template>
  <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
    <div
      v-for="item in items"
      :key="item.label"
      class="rounded-lg border border-[var(--border-color)] bg-[var(--card-color)] px-4 py-3"
    >
      <div class="text-xs text-[var(--text-color-3)]">
        {{ item.label }}
      </div>
      <div
        class="mt-1 text-2xl font-semibold tabular-nums"
        :class="toneClass[item.tone ?? 'default']"
      >
        {{ item.value }}
      </div>
    </div>
  </div>
</template>
