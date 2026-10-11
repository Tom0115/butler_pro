<script setup lang="ts">
import { NInput } from 'naive-ui';
import { useMutation, useQueryClient } from '@tanstack/vue-query';
import type { InventoryAdjustReason, StockItemDto } from '@butler/api-contracts';
import { INVENTORY_ADJUST_REASON_OPTIONS, INVENTORY_ADJUST_REASONS } from '@butler/api-contracts';
import { inventoryAdjustApi } from '@/api/inventory';
import MoneyInput from '@/components/ui/MoneyInput.vue';
import { cmpMoney, moneyText, sumText } from '@/utils/money';
import { toastSuccess } from '@/api/toast';

defineOptions({ name: 'StockQuickAdjust' });

/**
 * 实时库存行内快捷调整浮条（3.4 库存调整的唯一入口，2026-10-11 定稿——替代独立调整页 +
 * 弹窗；调整台账 = 出入库流水按类型「调整」筛选）。候选层架构与 ProSuggestLayer 同款：
 * Teleport body + fixed 视口坐标（token 走 :root 全局源，teleport 不断链），锚在数量格
 * 正下方、不盖锚格，底部放不下整体上翻；视口滚动/缩放/点击浮条外/Esc 即关闭，点击其他
 * 行数量格直接切换锚点（触点选择器 .qty-adjust-trigger 由宿主页持有）。
 * 语义只有 ± 增量（正入/负出）：整批账实对齐归盘点单，两入口不重叠——不做"改成实盘数"
 * 模式，防 set-to 把建单到确认期间的账面变动抹掉。
 * 原因 chips 默认记忆上次选择（localStorage 跨会话，值域校验后才采用）；±1 快捷钮只填入
 * 不即发（误触产生真流水的成本不对称），Enter 统一提交；提交数量经 moneyText 收敛为
 * canonical 两位文本再出线。失败浮条保持现场（错误 toast 由请求层统一出），可改可重提。
 */
const props = defineProps<{
  /** 当前调整目标：行数据 + 锚格元素（库存数量 td）；null = 关闭 */
  target: { row: StockItemDto; anchor: HTMLElement } | null;
}>();
const emit = defineEmits<{ close: []; adjusted: [] }>();

// ---------------- 表单状态 ----------------
const changeQty = ref('');
const remark = ref('');
const remarkOpen = ref(false);
const err = ref('');

const REASON_KEY = 'butler-quick-adjust-reason';
// 首次使用默认「其他」（不预设损耗事实）；存档值经值域校验才采用（常量演进后旧值失效）
function loadSavedReason(): InventoryAdjustReason {
  try {
    const v = localStorage.getItem(REASON_KEY);
    if (v && INVENTORY_ADJUST_REASON_OPTIONS.some((o) => o.value === v)) {
      return v as InventoryAdjustReason;
    }
  } catch {
    /* 存储不可用时走默认 */
  }
  return INVENTORY_ADJUST_REASONS.OTHER;
}
const reason = ref<InventoryAdjustReason>(loadSavedReason());

const qtyInput = ref<InstanceType<typeof MoneyInput> | null>(null);

// ---------------- 定位（锚格正下方，右缘对齐数量格） ----------------
const rootRef = ref<HTMLElement | null>(null);
const pos = reactive({ top: 0, left: 0 });

function layout() {
  const el = rootRef.value;
  const t = props.target;
  if (!el || !t) return;
  const r = t.anchor.getBoundingClientRect();
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  const MARGIN = 12;
  const GAP = 8;
  let top = r.bottom + GAP;
  // 底部放不下整体上翻（锚格上方留 GAP，同样不盖锚格）
  if (top + h > window.innerHeight - MARGIN) top = r.top - GAP - h;
  pos.top = Math.max(top, MARGIN);
  pos.left = Math.min(Math.max(r.right - w, MARGIN), window.innerWidth - MARGIN - w);
}

watch(
  () => props.target,
  (t) => {
    if (!t) return;
    // 换商品重开：数量与备注清空，原因保持会话级习惯
    changeQty.value = '';
    remark.value = '';
    remarkOpen.value = false;
    err.value = '';
    void nextTick(() => {
      layout();
      qtyInput.value?.focus();
    });
  },
  { flush: 'post' },
);

// ---------------- 关闭面：点外部 / 视口滚动与缩放 / Esc ----------------
function onDocPointerDown(e: PointerEvent) {
  if (!props.target) return;
  const el = e.target instanceof Element ? e.target : null;
  if (rootRef.value?.contains(el)) return;
  // 数量格触点不在此关闭——交给宿主页 toggle（同格再点=收起，异格=直接切换锚点）
  if (el?.closest('.qty-adjust-trigger')) return;
  emit('close');
}
function onViewportScroll() {
  if (props.target) emit('close');
}
function onDocKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && props.target) emit('close');
}
onMounted(() => {
  document.addEventListener('pointerdown', onDocPointerDown);
  document.addEventListener('scroll', onViewportScroll, { capture: true, passive: true });
  window.addEventListener('resize', onViewportScroll);
  document.addEventListener('keydown', onDocKeydown);
});
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocPointerDown);
  document.removeEventListener('scroll', onViewportScroll, { capture: true });
  window.removeEventListener('resize', onViewportScroll);
  document.removeEventListener('keydown', onDocKeydown);
});

// ---------------- ±1 快捷步进（累计填入，不即发） ----------------
function step(delta: number) {
  changeQty.value = moneyText(sumText(changeQty.value === '' ? '0' : changeQty.value, String(delta)));
  err.value = '';
}

// ---------------- 预览：调整后结存（展示层预览，落库以服务端为准） ----------------
const afterQty = computed(() => {
  const q = changeQty.value;
  if (q === '' || !/\d/.test(q)) return null;
  return sumText(props.target?.row.qty ?? '0', q);
});
// 方向着色与调整流水台账同语言：负（报损）红 / 正（报溢）绿 / 零灰
const afterDir = computed(() => {
  if (afterQty.value == null) return 0;
  return cmpMoney(afterQty.value, props.target?.row.qty ?? '0');
});

// ---------------- 提交 ----------------
const queryClient = useQueryClient();
const { mutateAsync: adjustAsync, isPending: submitting } = useMutation({
  mutationFn: (values: {
    productId: number;
    changeQty: string;
    reason: InventoryAdjustReason;
    remark: string | null;
  }) =>
    inventoryAdjustApi.adjustCreate({
      productId: values.productId,
      changeQty: values.changeQty,
      reason: values.reason,
      remark: values.remark,
    }),
  onSuccess: ({ afterQty: after }) => {
    toastSuccess(`已调整，调整后库存 ${after}`);
    try {
      localStorage.setItem(REASON_KEY, reason.value);
    } catch {
      /* 存储不可用时仅失去记忆能力 */
    }
    void queryClient.invalidateQueries({ queryKey: ['inventory'] });
    void queryClient.invalidateQueries({ queryKey: ['product'] });
    emit('adjusted');
  },
});

function submit() {
  const t = props.target;
  if (!t || submitting.value) return;
  const raw = changeQty.value;
  // 校验口径与调整流水时代一致（必填 + 非零）；金额归一交给 moneyText（Enter 路径可能未失焦）
  if (raw === '' || !/\d/.test(raw)) {
    err.value = '请输入调整数量';
    return;
  }
  if (/^-?0+(\.0+)?$/.test(raw)) {
    err.value = '调整数量不能为 0';
    return;
  }
  err.value = '';
  adjustAsync({
    productId: t.row.productId,
    changeQty: moneyText(raw),
    reason: reason.value,
    remark: remark.value.trim() || null,
  }).catch(() => {
    /* 失败 toast 已由请求层统一弹出；浮条保持现场，改数可重提 */
  });
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="target"
      ref="rootRef"
      role="dialog"
      aria-label="快捷调整库存"
      class="qa-pop"
      :style="{ top: `${pos.top}px`, left: `${pos.left}px` }"
    >
      <div class="mb-2.5 flex items-baseline justify-between gap-3">
        <span class="truncate text-sm font-semibold text-strong">
          {{ target.row.productName }}<span
            v-if="target.row.spec"
            class="font-normal text-faint"
          >（{{ target.row.spec }}）</span>
        </span>
        <span class="flex-none text-xs text-muted tabular-nums">当前 {{ target.row.qty }}</span>
      </div>
      <div
        class="mb-2.5 flex items-center gap-2"
        @keydown.enter.prevent="submit"
      >
        <span class="flex-none text-xs text-muted">调整</span>
        <money-input
          ref="qtyInput"
          :model-value="changeQty"
          size="small"
          placeholder="如 -2 或 5"
          class="flex-none"
          style="width: 96px"
          @update:model-value="(v: string) => { changeQty = v; err = '' }"
        />
        <button
          type="button"
          class="qa-step"
          title="填入 -1"
          @click="step(-1)"
        >−1</button>
        <button
          type="button"
          class="qa-step"
          title="填入 +1"
          @click="step(1)"
        >+1</button>
        <span class="flex-none whitespace-nowrap text-xs text-faint">正入 / 负出</span>
      </div>
      <div
        v-if="err"
        class="mb-2 text-xs text-error"
        role="alert"
      >
        {{ err }}
      </div>
      <div class="mb-2.5 flex flex-wrap gap-1.5">
        <button
          v-for="o in INVENTORY_ADJUST_REASON_OPTIONS"
          :key="o.value"
          type="button"
          class="qa-chip"
          :class="{ on: reason === o.value }"
          @click="reason = o.value"
        >{{ o.label }}</button>
      </div>
      <div
        v-if="remarkOpen"
        class="mb-2.5"
      >
        <n-input
          v-model:value="remark"
          size="small"
          maxlength="200"
          placeholder="补充说明（选填）"
        />
      </div>
      <div class="flex items-center justify-between border-t border-line-weak pt-2.5">
        <div class="flex items-center gap-3">
          <span class="text-xs text-muted">
            调整后<b
              class="ml-0.5 text-sm tabular-nums"
              :class="afterDir > 0 ? 'text-success' : afterDir < 0 ? 'text-error' : 'text-weak'"
            >{{ afterQty ?? '—' }}</b>
          </span>
          <button
            type="button"
            class="qa-remark-link"
            @click="remarkOpen = !remarkOpen"
          >{{ remarkOpen ? '收起备注' : '+ 备注' }}</button>
        </div>
        <div class="flex items-center gap-2">
          <span class="qa-kbd">Enter</span>
          <button
            type="button"
            class="qa-save"
            :disabled="submitting"
            @click="submit"
          >{{ submitting ? '保存中…' : '保存' }}</button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
/* 候选层浮卡：fixed 视口坐标（top/left 由 layout() 实测锚格写入），z 档与 ProSuggestLayer
   同层（压过表格与页签，naive toast 按实例递增仍在其上）；token 引 :root 全局源（坑 ㉛
   根治位），teleport 子树不断链 */
.qa-pop {
  position: fixed;
  z-index: 2000;
  width: 324px;
  padding: 14px 16px;
  background: var(--bp-surface);
  border: 1px solid var(--bp-line);
  border-radius: var(--bp-radius-lg);
  box-shadow: var(--bp-shadow-overlay);
}

.qa-step {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border: 1px solid var(--bp-line);
  border-radius: var(--bp-radius-md);
  background: var(--bp-surface);
  color: var(--bp-text-sub);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  transition: background-color 120ms;
}

.qa-step:hover {
  background: var(--bp-surface-muted);
  color: var(--bp-text-strong);
}

.qa-step:active {
  background: var(--bp-surface-shade);
}

.qa-chip {
  display: flex;
  align-items: center;
  height: 26px;
  padding: 0 10px;
  border: 1px solid var(--bp-line);
  border-radius: var(--bp-radius-xs);
  background: var(--bp-surface);
  color: var(--bp-text-sub);
  font-size: 12px;
  cursor: pointer;
  transition: background-color 120ms;
}

.qa-chip:hover {
  background: var(--bp-surface-muted);
}

.qa-chip.on {
  background: var(--bp-primary-bg);
  border-color: transparent;
  color: var(--bp-primary);
  font-weight: 500;
}

.qa-remark-link {
  border: none;
  background: none;
  padding: 0;
  color: var(--bp-text-weak);
  font-size: 12px;
  border-bottom: 1px dashed var(--bp-text-faint);
  cursor: pointer;
}

.qa-remark-link:hover {
  color: var(--bp-text-strong);
}

.qa-kbd {
  font-size: 11px;
  color: var(--bp-text-weak);
  border: 1px solid var(--bp-line);
  border-bottom-width: 2px;
  border-radius: var(--bp-radius-xs);
  padding: 1px 5px;
  background: var(--bp-surface-muted);
}

.qa-save {
  height: 30px;
  padding: 0 14px;
  border: none;
  border-radius: var(--bp-radius-md);
  background: var(--bp-primary);
  color: var(--bp-text-invert);
  font-size: 13px;
  cursor: pointer;
  transition: background-color 120ms;
}

.qa-save:hover {
  background: var(--bp-primary-hover);
}

.qa-save:disabled {
  opacity: 0.6;
  cursor: default;
}
</style>
