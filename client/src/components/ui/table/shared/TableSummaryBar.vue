<script setup lang="ts">
import type { TableSummarySegment } from './summary-types';

defineOptions({ name: 'TableSummaryBar' });

defineProps<{
  label?: string;
  segments?: TableSummarySegment[];
  note?: string;
}>();
</script>

<template>
  <div
    v-if="segments"
    class="pt-summary"
  >
    <span class="pt-summary-label">{{ label ?? '合计' }}</span>
    <span
      v-for="seg in segments"
      :key="seg.label"
      class="pt-summary-item"
    >
      <span class="seg-label">{{ seg.label }}</span>
      <span class="seg-value">{{ seg.value }}</span>
    </span>
    <span
      v-if="note"
      class="pt-summary-note"
    >{{ note }}</span>
  </div>
</template>

<style scoped src="./table-summary.css"></style>
