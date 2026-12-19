<template>
  <component
    :is="props.as"
    :type="props.as === 'button' ? 'button' : undefined"
    :disabled="props.as === 'button' ? props.disabled : undefined"
    :role="props.as === 'span' ? 'button' : undefined"
    :tabindex="props.as === 'span' ? (props.disabled ? -1 : 0) : undefined"
    :aria-disabled="props.disabled ? 'true' : undefined"
    :aria-label="props.label"
    class="ib-skin"
    :class="sizeClass"
    @keydown="onKeydown"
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
    label: string;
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

function onKeydown(event: KeyboardEvent) {
  if (props.as !== 'span' || props.disabled) return;
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  (event.currentTarget as HTMLElement | null)?.click();
}
</script>

<style scoped src="./icon-button.css"></style>
