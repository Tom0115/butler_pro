<template>
  <component
    :is="props.as"
    :type="props.as === 'button' ? 'button' : undefined"
    :disabled="props.as === 'button' ? props.disabled : undefined"
    :role="props.as === 'span' ? 'button' : undefined"
    :tabindex="props.as === 'span' ? (props.disabled ? -1 : 0) : undefined"
    :aria-disabled="props.as === 'span' && props.disabled ? 'true' : undefined"
    :aria-label="props.label || undefined"
    :class="classes"
    @keydown="onKeydown"
  >
    <app-icon :name="props.name" />
  </component>
</template>

<script setup lang="ts">
import AppIcon from '@/components/ui/app-icon/AppIcon.vue';
import type { IconName } from '@/components/ui/app-icon/icons';
import { iconButtonClass, type IconButtonHost, type IconButtonSize, type IconButtonTone } from './variants';

const props = withDefaults(
  defineProps<{
    name: IconName;
    label?: string;
    disabled?: boolean;
    size?: IconButtonSize;
    tone?: IconButtonTone;
    as?: IconButtonHost;
  }>(),
  {
    label: '',
    size: 'md',
    tone: 'default',
    as: 'button',
  },
);

const classes = computed(() =>
  iconButtonClass({
    size: props.size,
    tone: props.tone,
    disabled: props.disabled,
    as: props.as,
  }),
);

function onKeydown(event: KeyboardEvent) {
  if (props.as !== 'span' || props.disabled) return;
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  (event.currentTarget as HTMLElement | null)?.click();
}
</script>
