<script setup lang="ts">
import { computed } from 'vue';
import { TONE_VARS, type StatusTone } from '@/styles/status';

const props = withDefaults(defineProps<{ tone: StatusTone; label?: string }>(), {
  label: '',
});

const toneStyle = computed(() => ({
  backgroundColor: TONE_VARS[props.tone].bg,
  color: TONE_VARS[props.tone].text,
}));
</script>

<template>
  <div
    class="inline-flex h-5 items-center justify-center rounded-xs px-2 text-xs leading-none"
    :style="toneStyle"
  >
    <span>
      <slot>{{ label }}</slot>
    </span>
  </div>
</template>
