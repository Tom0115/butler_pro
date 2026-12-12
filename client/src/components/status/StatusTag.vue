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
  <span
    class="inline-flex h-5 items-center rounded-xs px-2 text-xs"
    :style="toneStyle"
  >
    <span class="translate-y-[0.5px] [text-box-trim:trim-both] [text-box-edge:text]">
      <slot>{{ label }}</slot>
    </span>
  </span>
</template>
