<template>
  <div class="sh-skin flex h-full min-h-0 flex-col overflow-hidden rounded-container border border-(--sh-edge) bg-(--sh-face)">
    <div
      v-if="$slots.filters || $slots['filters-more']"
      class="flex-none border-b border-b-(--sh-edge) px-4 py-3"
    >
      <div class="flex min-w-0 flex-wrap items-center gap-2">
        <slot name="filters" />
        <n-button
          v-if="$slots['filters-more']"
          quaternary
          @click="moreOpen = !moreOpen"
        >
          <span class="flex items-center gap-1">
            {{ moreOpen ? '收起筛选' : '更多筛选' }}
            <n-tag
              v-if="moreActiveCount > 0"
              type="info"
              size="tiny"
              :bordered="false"
              round
            >
              {{ moreActiveCount }}
            </n-tag>
            <app-icon
              name="arrow-down"
              class="text-12 transition-transform"
              :class="moreOpen ? 'rotate-180' : undefined"
            />
          </span>
        </n-button>
      </div>
      <div
        v-if="$slots['filters-more'] && moreOpen"
        class="mt-3 border-t border-t-(--sh-edge) pt-3"
      >
        <div class="grid grid-cols-1 gap-x-4 gap-y-3 md:grid-cols-2 xl:grid-cols-3">
          <slot name="filters-more" />
        </div>
      </div>
    </div>
    <div
      v-if="$slots['toolbar-left'] || $slots.actions"
      class="flex flex-none flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2"
    >
      <div
        v-if="$slots['toolbar-left']"
        class="flex min-w-0 flex-1 flex-wrap items-center gap-2"
      >
        <slot name="toolbar-left" />
      </div>
      <div
        v-else
        class="min-w-0 flex-1"
      />
      <div
        v-if="$slots.actions"
        class="ml-auto flex shrink-0 items-center gap-2"
      >
        <slot name="actions" />
      </div>
    </div>
    <div class="flex min-h-0 flex-1 flex-col">
      <slot />
    </div>
    <div
      v-if="$slots['footer-left'] || $slots['footer-right']"
      class="flex flex-none items-center justify-between gap-3 border-t border-t-(--sh-edge) px-4 py-3"
    >
      <div class="flex min-w-0 flex-1 items-center gap-3">
        <slot name="footer-left" />
      </div>
      <div class="flex shrink-0 items-center gap-3">
        <slot name="footer-right" />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { NButton, NTag } from 'naive-ui';
import AppIcon from '@/components/ui/app-icon/AppIcon.vue';

defineOptions({ name: 'ListShell' });

withDefaults(
  defineProps<{
    moreActiveCount?: number;
  }>(),
  { moreActiveCount: 0 },
);

const moreOpen = ref(false);
</script>

<style scoped src="./shells.css"></style>
