<template>
  <div class="sh-skin flex h-full min-h-0 flex-col overflow-hidden rounded-container border border-(--sh-edge) bg-(--sh-face)">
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
      class="flex flex-none items-center justify-end gap-2 border-t border-t-(--sh-edge) px-5 py-3"
    >
      <slot name="footer" />
    </div>
  </div>
</template>

<script setup lang="ts">
defineOptions({ name: 'FormShell' });

withDefaults(defineProps<{ size?: 'narrow' | 'wide' }>(), { size: 'narrow' });
</script>

<style scoped src="./shells.css"></style>
