<template>
  <div class="flex h-10 w-full items-center">
    <button
      type="button"
      :disabled="reserved"
      class="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-control px-2 text-left text-14 transition-colors"
      :class="reserved ? 'cursor-default text-secondary' : 'cursor-pointer text-strong hover:bg-surface-selected hover:text-primary-text'"
      @click="onNavigate"
    >
      <span class="min-w-0 flex-1 truncate">{{ title }}</span>
      <span
        v-if="reserved"
        class="inline-flex h-5 shrink-0 items-center rounded-chip bg-surface-sunken px-1.5 text-12 font-medium text-secondary"
      >规划中</span>
      <span
        v-else-if="badgeCount"
        class="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-error-bg px-1.5 text-12 font-medium text-error-text"
      >{{ badgeCount }}</span>
    </button>
    <app-icon-button
      v-if="quickAdd"
      name="plus"
      :label="`新增${title}`"
      :title="`新增${title}`"
      size="lg"
      tone="accent"
      @click="onQuickAdd"
    />
  </div>
</template>

<script setup lang="ts">
import type { NavActionId } from '@/app/nav-actions';
import type { NavPage } from '@/app/nav-types';
import { pageTitle } from '@/app/nav-selectors';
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
const reserved = computed(() => props.page.kind === 'reserved');
const quickAdd = computed(() => (props.page.kind === 'live' ? props.page.quickAdd : undefined));

function onNavigate() {
  if (props.page.kind === 'live') emit('navigate', props.page.route);
}

function onQuickAdd() {
  if (quickAdd.value) emit('quick-add', quickAdd.value);
}
</script>
