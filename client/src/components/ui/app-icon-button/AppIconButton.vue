<template>
  <component
    :is="props.as"
    :type="props.as === 'button' ? 'button' : undefined"
    :disabled="props.as === 'button' ? props.disabled : undefined"
    class="ib-skin"
    :class="[sizeClass, { 'ib-disabled': props.disabled }]"
  >
    <app-icon :name="props.name" />
  </component>
</template>

<script setup lang="ts">
import AppIcon from '@/components/ui/app-icon/AppIcon.vue';
import type { IconName } from '@/components/ui/app-icon/icons';
import { iconButtonSizeClass, type IconButtonHost, type IconButtonSize } from './variants';

const props = withDefaults(
  defineProps<{
    name: IconName;
    disabled?: boolean;
    size?: IconButtonSize;
    as?: IconButtonHost;
  }>(),
  {
    size: 'md',
    as: 'button',
  },
);

const sizeClass = computed(() => iconButtonSizeClass(props.size));
</script>

<style scoped src="./icon-button.css"></style>
