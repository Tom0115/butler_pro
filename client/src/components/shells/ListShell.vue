<template>
  <div class="sh-skin flex h-full min-h-0 flex-col overflow-hidden rounded-container border border-(--sh-edge) bg-(--sh-face)">
    <div
      v-if="$slots.toolbar || $slots['toolbar-right']"
      class="flex flex-none items-center gap-2 border-b border-b-(--sh-edge) px-4 py-3"
    >
      <div class="flex min-w-0 flex-1 items-center gap-2">
        <slot name="toolbar" />
      </div>
      <div
        v-if="$slots['toolbar-right']"
        class="flex flex-none items-center gap-2"
      >
        <slot name="toolbar-right" />
      </div>
    </div>
    <div class="flex min-h-0 flex-1 flex-col">
      <slot />
    </div>
    <div
      v-if="$slots.footer"
      class="flex flex-none items-center justify-between gap-3 border-t border-t-(--sh-edge) px-4 py-3"
    >
      <slot name="footer" />
    </div>
  </div>
</template>

<script setup lang="ts">
defineOptions({ name: 'ListShell' });
</script>

<style scoped src="./shells.css"></style>
