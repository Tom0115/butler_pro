<template>
  <div class="flex h-full min-h-0 flex-col overflow-hidden rounded-container border border-line-divider bg-plane-card">
    <div class="min-h-0 flex-1 overflow-y-auto">
      <div
        class="mx-auto w-full px-8 py-6"
        :class="size === 'wide' ? 'max-w-form' : 'max-w-form-narrow'"
      >
        <slot />
      </div>
    </div>
    <div
      v-if="$slots.footer"
      class="flex flex-none items-center justify-end gap-2 border-t border-line-divider px-5 py-3"
    >
      <slot name="footer" />
    </div>
  </div>
</template>

<script setup lang="ts">
defineOptions({ name: 'FormShell' });

withDefaults(defineProps<{ size?: 'narrow' | 'wide' }>(), { size: 'narrow' });
</script>
