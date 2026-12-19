<template>
  <div class="flex h-10 w-full items-center">
    <button
      type="button"
      class="flex h-10 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-control px-2 text-left text-14 text-(--bp-ink-strong) transition-colors hover:bg-(--sb-item-active) hover:text-(--sb-item-active-text)"
      @click="onNavigate"
    >
      <span class="min-w-0 flex-1 truncate">{{ title }}</span>
      <span
        v-if="badgeCount"
        class="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-error-bg px-1.5 text-12 font-medium text-error-text"
      >{{ badgeCount }}</span>
    </button>
    <app-icon-button
      v-if="quickAdd"
      name="plus"
      :label="`新增${title}`"
      :title="`新增${title}`"
      size="lg"
      color="text-(--bp-icon-secondary) hover:bg-primary-bg hover:text-primary-text active:bg-primary-border"
      @click="onQuickAdd"
    />
  </div>
</template>

<script setup lang="ts">
import type { NavActionId } from '@/app/nav/actions';
import type { NavPage } from '@/app/nav/types';
import { pageTitle } from '@/app/nav/selectors';
import type { RouteKey } from '@/app/route-defs';
import AppIconButton from '@/components/ui/app-icon-button/AppIconButton.vue';

const props = defineProps<{
  page: NavPage;
  badgeCount: number | undefined;
}>();

const emit = defineEmits<{
  navigate: [route: RouteKey];
  'quick-add': [actionId: NavActionId];
}>();

const title = computed(() => pageTitle(props.page));
const quickAdd = computed(() => props.page.quickAdd);

function onNavigate() {
  emit('navigate', props.page.route);
}

function onQuickAdd() {
  if (quickAdd.value) emit('quick-add', quickAdd.value);
}
</script>
