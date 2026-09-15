<script setup lang="ts">
import { ICONS, type IconName } from './icons';
defineOptions({ name: 'AppIcon' });

const props = withDefaults(
  defineProps<{
    /** 图标语义名（注册表见 ./icons.ts） */
    name: IconName;
    /** 边长（px），默认 16 */
    size?: number;
    /** 线宽，lucide 默认 2 */
    strokeWidth?: number;
  }>(),
  { size: 16, strokeWidth: 2 },
);

const comp = computed(() => ICONS[props.name]);
</script>

<template>
  <component
    :is="comp"
    :size="size"
    :stroke-width="strokeWidth"
  />
</template>
