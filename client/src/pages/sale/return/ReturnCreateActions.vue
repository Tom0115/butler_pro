<script setup lang="ts">
import { NButton, NPopconfirm } from 'naive-ui';

defineOptions({ name: 'ReturnCreateActions' });

defineProps<{
  sourceMode: 'new' | 'from' | 'copy' | 'edit';
  submitting: boolean;
  filledCount: number;
}>();

const emit = defineEmits<{
  clear: [];
  print: [];
  save: [];
}>();
</script>

<template>
  <!-- 编辑态无清空：修单没有"放弃重开"语义（离开页签走换单守卫确认） -->
  <n-popconfirm
    v-if="sourceMode !== 'edit' && filledCount > 0"
    @positive-click="emit('clear')"
  >
    <template #trigger>
      <n-button :disabled="submitting">
        清空
      </n-button>
    </template>
    清空当前单据？已录明细与单据头将被丢弃
  </n-popconfirm>
  <n-button
    v-else-if="sourceMode !== 'edit'"
    :disabled="submitting"
    @click="emit('clear')"
  >
    清空
  </n-button>
  <n-button
    v-if="sourceMode !== 'edit'"
    ghost
    type="primary"
    :disabled="submitting"
    @click="emit('print')"
  >
    保存并打印
  </n-button>
  <n-button
    type="primary"
    :loading="submitting"
    @click="emit('save')"
  >
    {{ sourceMode === 'edit' ? '保存修改' : '保存' }}
  </n-button>
</template>
