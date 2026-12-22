<template>
  <div
    class="aa-skin flex items-center gap-3 rounded-container border border-(--aa-border) bg-(--aa-bg) px-5 py-4 text-14 text-(--bp-ink-body)"
    :class="typeClasses.rootClass"
  >
    <app-icon
      v-if="showIcon"
      :name="typeClasses.iconName"
      class="shrink-0 text-20"
      :class="typeClasses.iconClass"
    />
    <div class="min-w-0 flex-1">
      <slot />
    </div>
    <div
      v-if="$slots.actions"
      class="flex shrink-0 items-center gap-2"
    >
      <slot name="actions" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import AppIcon from '@/components/ui/app-icon/AppIcon.vue';
import { APP_ALERT_TYPE_CLASSES, type AppAlertType } from './variants';

defineOptions({ name: 'AppAlert' });

const props = withDefaults(
  defineProps<{
    type: AppAlertType;
    showIcon?: boolean;
  }>(),
  { showIcon: true },
);

const typeClasses = computed(() => APP_ALERT_TYPE_CLASSES[props.type]);
</script>

<style scoped src="./app-alert.css"></style>
