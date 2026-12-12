<script setup lang="ts">
import { NButton, NProgress } from 'naive-ui';

defineOptions({ name: 'StepCommit' });

defineProps<{
  processed: number;
  total: number;
  progress: number;
  cancelling: boolean;
}>();

const emit = defineEmits<{ cancel: [] }>();
</script>

<template>
  <div class="flex flex-col items-center gap-6 py-12">
    <n-progress
      type="line"
      :percentage="progress"
      :height="14"
      style="width: 420px"
    />
    <div class="text-sm text-[var(--text-color-3)]">
      正在提交：{{ processed }} / {{ total }} 行
    </div>
    <n-button
      type="warning"
      :disabled="cancelling"
      @click="emit('cancel')"
    >
      {{ cancelling ? '正在取消…' : '取消提交（已提交的分片保留）' }}
    </n-button>
  </div>
</template>
