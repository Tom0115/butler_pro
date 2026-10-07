<script setup lang="ts">
import { nextTick, ref } from 'vue';
import MoneyInput from '@/components/ui/MoneyInput.vue';

defineOptions({ name: 'PriceEditCell' });

// 行内"双击进入编辑 + 提交"价格格（商品列表，Excel 惯例防误触）：展示态纯文本（悬停可编辑
// 提示见样式），双击才进入编辑态——单击是浏览/选中语义，无副作用。编辑态 = MoneyInput 聚焦
// 全选（直接打字即覆盖）；Enter/失焦提交、Esc 取消；值为空或与现值数值相同 = 无改动，静默
// 退出不请求；submit reject 保持编辑态不丢输入（错误提示由 axios 拦截器统一 toast，
// 误改兜底靠调用方 toast 上的撤销按钮）。语义移植自 data-table 域的 inline-edit-cell
const props = defineProps<{
  // 展示文本（空串按 emptyText 显示）
  display: string;
  // 编辑初值（原始字符串；空串 = 从空开始，如进货价未设置的首填）
  initial: string;
  // 提交（值已变化且非空才调用）；resolve 退出编辑态，reject 保持
  submit: (v: string) => Promise<void>;
  // 失焦钳制下限（canonical 文本），透传 MoneyInput
  min?: string;
  // 空值占位文本（如"未设置"）
  emptyText?: string;
}>();

const editing = ref(false);
const saving = ref(false);
const draft = ref('');
const inputRef = ref<InstanceType<typeof MoneyInput> | null>(null);

function startEdit() {
  if (saving.value) return;
  draft.value = props.initial;
  editing.value = true;
  void nextTick(() => inputRef.value?.focus?.());
}

function cancel() {
  editing.value = false;
}

async function commit() {
  if (!editing.value || saving.value) return;
  const v = draft.value.trim();
  // 空值或与现值数值相同（"3.5" vs "3.50"）= 无改动，静默退出
  if (v === '' || Number(v) === Number(props.initial)) {
    editing.value = false;
    return;
  }
  saving.value = true;
  try {
    await props.submit(v);
    editing.value = false;
  } catch {
    // 失败保持编辑态，已填内容不丢（错误已由拦截器 toast）
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <!-- focusout（blur 冒泡版）：点出输入框即提交；宽 104 与 MoneyInput 行内形态同款 -->
  <span
    v-if="editing"
    class="price-edit is-editing"
    @focusout="commit()"
  >
    <money-input
      ref="inputRef"
      v-model="draft"
      style="width: 104px"
      :min="min"
      :disabled="saving"
      size="small"
      @keydown.enter.prevent="commit()"
      @keydown.esc.prevent="cancel()"
    />
  </span>
  <span
    v-else
    class="price-edit is-display tabular-nums"
    title="双击修改价格"
    @dblclick.stop="startEdit()"
  >
    {{ display || emptyText || '—' }}
  </span>
</template>

<style scoped>
.price-edit {
  display: inline-flex;
  width: 100%;
  align-items: center;
  justify-content: flex-end;
}

.price-edit.is-display {
  cursor: text;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  border-radius: var(--bp-radius-xs);
}

.price-edit.is-display:hover {
  background: var(--bp-primary-bg);
}
</style>
