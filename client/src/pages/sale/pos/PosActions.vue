<script setup lang="ts">
import { NBadge, NButton, NCheckbox, NPopconfirm } from 'naive-ui';

defineOptions({ name: 'PosActions' });

defineProps<{
  sourceMode: 'new' | 'copy' | 'edit';
  submitting: boolean;
  printMode: boolean;
  continueAfterSave: boolean;
  holdCount: number;
  holdSaving: boolean;
  filledCount: number;
}>();

const emit = defineEmits<{
  'update:continueAfterSave': [value: boolean];
  hold: [];
  clear: [];
  print: [];
  save: [];
}>();
</script>

<template>
  <!-- 保存去向开关：勾选 = 连续开单；默认跳详情核单。编辑模式不出 -->
  <label
    v-if="sourceMode !== 'edit'"
    class="mr-1 flex cursor-pointer select-none items-center gap-1.5 text-sm text-muted"
  >
    <n-checkbox
      :checked="continueAfterSave"
      size="small"
      @update:checked="(v: boolean) => emit('update:continueAfterSave', v)"
    />
    保存后继续开单
  </label>
  <!-- 挂单/取单：单按钮按现场状态分派 -->
  <n-badge
    v-if="sourceMode !== 'edit'"
    :value="holdCount"
    :max="99"
    :show="holdCount > 0"
    type="info"
  >
    <n-button
      :loading="holdSaving && filledCount > 0"
      :disabled="submitting"
      @click="emit('hold')"
    >
      {{ filledCount > 0 ? '挂单' : `取单${holdCount ? `（${holdCount}）` : ''}` }}
    </n-button>
  </n-badge>
  <n-popconfirm
    v-if="sourceMode !== 'edit' && filledCount > 0"
    @positive-click="emit('clear')"
  >
    <template #trigger>
      <n-button :disabled="submitting">
        清空
      </n-button>
    </template>
    清空当前单据？已录明细与结算信息将被丢弃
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
    type="primary"
    ghost
    :loading="submitting && printMode"
    :disabled="submitting"
    @click="emit('print')"
  >
    保存并打印
  </n-button>
  <n-button
    type="primary"
    :loading="submitting && !printMode"
    :disabled="submitting"
    @click="emit('save')"
  >
    {{ sourceMode === 'edit' ? '保存修改' : '保存' }}
  </n-button>
</template>
