<script setup lang="ts">
import { NButton, NInputNumber } from 'naive-ui';
import AppIcon from '@/components/app-icon/AppIcon.vue';
defineOptions({ name: 'PrintToolbar' });

const props = defineProps<{
  offsetY: number;
  offsetX: number;
  /** 单据可打印（未出库等状态时禁用打印按钮） */
  canPrint: boolean;
}>();

const emit = defineEmits<{
  'update:offsetY': [value: number];
  'update:offsetX': [value: number];
  print: [];
}>();

/** 打印偏移校准条（毫米，正 = 下/右）+ 打印按钮；仅屏幕显示（打印时被 CSS 隐藏） */
function onOffsetY(v: number | null) {
  emit('update:offsetY', v ?? 0);
}
function onOffsetX(v: number | null) {
  emit('update:offsetX', v ?? 0);
}
function onPrint() {
  if (props.canPrint) emit('print');
}
</script>

<template>
  <div
    class="print-controls"
    style="padding: 16px; display: flex; gap: 16px; align-items: center; flex-wrap: wrap"
  >
    <strong>打印偏移校准（毫米，正=下/右）：</strong>
    <span style="display: inline-flex; gap: 8px; align-items: center">
      上下
      <n-input-number
        :value="offsetY"
        :min="-20"
        :max="20"
        :precision="1"
        style="width: 110px"
        @update:value="onOffsetY"
      />
      左右
      <n-input-number
        :value="offsetX"
        :min="-20"
        :max="20"
        :precision="1"
        style="width: 110px"
        @update:value="onOffsetX"
      />
    </span>
    <n-button
      type="primary"
      :disabled="!canPrint"
      @click="onPrint"
    >
      <template #icon>
        <app-icon
          name="printer"
          :size="14"
        />
      </template>
      打印
    </n-button>
    <slot />
  </div>
</template>
