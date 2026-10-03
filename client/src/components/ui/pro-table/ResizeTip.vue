<script setup lang="ts">
import { computed, type Ref } from 'vue';

defineOptions({ name: 'ProTableResizeTip' });

// 拖拽中的实时像素浮标（AG Grid/MUI 同款）。必须独立成渲染单元：state 每帧更新时
// 只重渲染本小组件——若浮标住在 ProTable 模板里，主表会跟着每帧重渲染，colgroup 的
// <col :style> 会被重新 patch，把拖拽期间直写的内联宽度拉回定义值（实时跟手失效）
const props = defineProps<{
  state: Ref<{ key: string; width: number } | null>;
  colKey: string;
}>();

const visible = computed(() => props.state.value?.key === props.colKey);
const width = computed(() => props.state.value?.width ?? 0);
</script>

<template>
  <span
    v-if="visible"
    class="pt-resize-tip"
    aria-hidden="true"
  >
    {{ width }} px
  </span>
</template>

<style scoped>
/* 表头右缘下方的深色小徽标（absolute 相对 sticky th 定位上下文） */
.pt-resize-tip {
  position: absolute;
  top: 100%;
  right: 0;
  z-index: 4;
  margin-top: 2px;
  padding: 1px 6px;
  border-radius: 3px;
  background: rgba(0, 0, 0, 0.75);
  color: #fff;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  pointer-events: none;
}
</style>
