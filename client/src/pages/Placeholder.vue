<template>
  <div class="flex h-full flex-col overflow-auto bg-plane-canvas p-8">
    <div class="flex flex-1 items-center justify-center">
      <section class="w-full max-w-96 rounded-container border border-line-divider bg-plane-card p-6 shadow-card">
        <n-text
          depth="1"
          tag="p"
          class="text-16 font-semibold"
        >
          {{ title }}
        </n-text>
        <n-text
          depth="3"
          tag="p"
          class="mt-2 text-13"
        >
          页面建设中，敬请期待。
        </n-text>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
defineOptions({ name: 'Placeholder' });

const route = useRoute();

const title = computed(() => (typeof route.meta.title === 'string' ? route.meta.title : '页面建设中'));
</script>
