<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import MoneyInput from '@/components/ui/MoneyInput.vue';
import { toastWarning } from '@/api/toast';

defineOptions({ name: 'PriceEditCell' });

// 行内"双击进入编辑 + 提交"价格格（商品列表，Excel 惯例防误触）：展示态纯文本（悬停可编辑
// 提示见样式），双击才进入编辑态——单击是浏览/选中语义，无副作用。编辑态 = MoneyInput 聚焦
// 全选（直接打字即覆盖）；Enter/失焦提交、Esc 取消；与现值数值相同 = 无改动，静默退出不请求；
// 空值语义按字段分档（2026-11-04）：进货价（clearable）空值 = 清空并落一条"清空"历史，
// 售价空值 = 提示后退出（必填）。submit reject 保持编辑态不丢输入（错误提示由 axios 拦截器统一
// toast，误改兜底靠调用方 toast 上的撤销按钮）。语义移植自 data-table 域的 inline-edit-cell
const props = defineProps<{
  // 展示文本（空串按 emptyText 显示）
  display: string;
  // 编辑初值（原始字符串；空串 = 从空开始，如进货价未设置的首填）
  initial: string;
  // 提交（值已变化才调用）；resolve 退出编辑态，reject 保持。传 null = 清空该价格（仅 clearable 时）
  submit: (v: string | null) => Promise<void>;
  // 失焦钳制下限（canonical 文本），透传 MoneyInput
  min?: string;
  // 空值占位文本（如"未设置"）
  emptyText?: string;
  // 编辑态参考行（如「上次调价 39.00→45.00 · 10-02 张三」）：popover 浮于格上方——
  // 格内不涨高（ProTable 行高固定），且 .pt-cell-inner 裁剪格外定位，必须 teleport
  reference?: string;
  // 非阻断警示阈值（canonical 金额文本）：draft 低于该值时 popover 追加警示行，不拦提交
  // （售价低于进货价提示，2026-10-16 用户定稿：提示但不强制——引流品亏本卖是合法决策）
  warnBelow?: string;
  // 允许清空（空值提交为 null）：目前只有进货价开放（2026-11-04 契约放宽可空）。
  // 售价必填，空值仍按"不能为空"提示
  clearable?: boolean;
}>();

const emit = defineEmits<{ editStart: []; editEnd: [] }>();

const editing = ref(false);
const saving = ref(false);
const draft = ref('');
const inputRef = ref<InstanceType<typeof MoneyInput> | null>(null);

watch(editing, (v) => {
  if (v) emit('editStart');
  else emit('editEnd');
});

const warnBelowCost = computed(() => {
  if (!props.warnBelow || draft.value.trim() === '') return false;
  return Number(draft.value) < Number(props.warnBelow);
});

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
  // 空值语义（2026-11-04）：clearable 字段（进货价）= 清空，提交 null；售价必填，清空仍是提示后退出——
  // 悄悄退出会让用户以为清空成功
  const clearing = v === '';
  if (clearing && !props.clearable) {
    toastWarning('售价不能为空');
    editing.value = false;
    return;
  }
  if (clearing && props.initial.trim() === '') {
    // 本来就是「未设置」，清空等于没改
    editing.value = false;
    return;
  }
  // 与现值数值相同（"3.5" vs "3.50"）= 无改动，静默退出。
  // 必须先排除 initial === ''：Number('') === 0，否则给"未设置"的进货价输 0.00 会被当成
  // 没改而吞掉（0 是合法价格，坑 55 的数值比较陷阱）。
  if (!clearing && props.initial.trim() !== '' && Number(v) === Number(props.initial)) {
    editing.value = false;
    return;
  }
  saving.value = true;
  try {
    await props.submit(clearing ? null : v);
    editing.value = false;
  } catch {
    // 失败保持编辑态，已填内容不丢（错误已由拦截器 toast）
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <!-- focusout（blur 冒泡版）：点出输入框即提交；宽 104 与 MoneyInput 行内形态同款。
       vueuc/follower 要求 trigger 插槽恒恰好一个子节点——两态 v-if/v-else 同置槽内 -->
  <n-popover
    trigger="manual"
    :show="editing && (!!reference || warnBelowCost)"
    placement="top"
    :show-arrow="true"
  >
    <template #trigger>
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
    <div class="price-ref">
      <span
        v-if="reference"
        class="price-ref-line"
      >{{ reference }}</span>
      <span
        v-if="warnBelowCost"
        class="price-ref-line text-warning"
      >低于进货价 ¥{{ warnBelow }}，确认无误可保存</span>
    </div>
  </n-popover>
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

.price-ref {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 12px;
  line-height: 1.5;
}

.price-ref-line {
  white-space: nowrap;
}
</style>
