<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { NInput } from 'naive-ui';
import { isMinLteMax, isValidMoneyBound, normalizeMoneyBlurValue, sanitizeMoneyInput } from './rules';

defineOptions({ name: 'MoneyInput' });

// 金额/数量输入统一组件（9.10 strict string 契约的输入面）：
// - 受控值为字符串文本，出参恒为 string（空即 ''，null 入参兼容显示为空）
// - 输入期净化：全角数字/千分位逗号/杂字符收敛为打字中间态，并在 nextTick 强制回写
//   原生 input——DOM 与状态永不失同步（粘贴/IME 提交的垃圾值不会"看着改了实际没改"）
// - 失焦归一：half-up 舍入 → min/max 钳制 → -0 归一；无数字的中间态归一为空串，
//   全程不抛异常（'.'、'-.' 停留失焦即清空，不会炸进 ErrorBoundary）
// - 聚焦全选（地址栏模式）：任何方式聚焦都全选——跳格/键盘 Tab/程序化 focus() 在 focus 事件内
//   立即全选，鼠标/触屏点击在 mouseup 时全选（focus 时选会被随后的 mouseup 塌缩回点击处，表现为
//   "闪一下就没"）；直接打字即覆盖旧值，配合"焦点跳数量格可直改"的键盘流（9.4）。全选态内再点击
//   一次 → 塌缩为光标定位（微调某一位走这里，已聚焦的格子不会再触发 focus 事件，浏览器原生行为）；
//   拖选范围/双击选词原生手势不受影响
// - 页面禁止直接用 n-input-number 承载金额（其值为 number，违反 strict string 铁律）
const props = withDefaults(
  defineProps<{
    // 字符串文本；null/undefined 视为空
    modelValue?: string | null;
    placeholder?: string;
    disabled?: boolean;
    readonly?: boolean;
    clearable?: boolean;
    // 失焦归一的小数位（金额/数量 2，成本 4）
    precision?: number;
    // 失焦钳制下限（canonical 文本，≤precision 位小数；非法值忽略钳制并 dev 告警）
    min?: string;
    // 失焦钳制上限（canonical 文本，≤precision 位小数；非法值忽略钳制并 dev 告警）
    max?: string;
    size?: 'small' | 'medium' | 'large';
    // 透传给原生 input 的属性，展开在默认 inputmode: 'decimal' 之后——
    // 即调用方可显式覆盖 inputmode（有意的逃逸阀，供不需要数字键盘的特殊场景使用）
    inputProps?: Record<string, unknown>;
  }>(),
  { precision: 2 },
);

const emit = defineEmits<{ 'update:modelValue': [value: string]; blur: [FocusEvent] }>();

const inputRef = ref<InstanceType<typeof NInput> | null>(null);

// ---------------------------------------------------------------------------
// 聚焦全选（地址栏模式）：
// - focus 事件（跳格/键盘 Tab/程序化 focus()，此时无指针按下）→ 立即全选
// - 鼠标/触屏点击聚焦 → focus 时先不选（会被随后的 mouseup 塌缩回点击处，"闪一下就没"），
//   mouseup 时补全选——仅当"按下前不在本框"（区分二次点击定位）且"选区是塌缩态"（保护拖选
//   范围不被覆盖）两个条件同时成立
// - 全选态内再点击一次 → 浏览器原生塌缩为光标定位（已聚焦不再触发 focus，零代码）
// pointerDown/wasFocused 纯事件配对闭包，不进响应式；监听器挂组件根元素（naive 不转发
// mousedown fallthrough），覆盖点 padding 聚焦的场景。已知边界：按下后拖出输入框外松开，
// 根元素收不到 mouseup，本次不全选（罕见，下次聚焦自愈）
// ---------------------------------------------------------------------------
let pointerDown = false;
let wasFocusedAtMousedown = false;
let rootEl: HTMLElement | null = null;

function handleRootMousedown() {
  pointerDown = true;
  wasFocusedAtMousedown = rootEl?.contains(document.activeElement) ?? false;
}

function handleFocus() {
  if (!pointerDown) inputRef.value?.select();
}

function handleRootMouseup() {
  if (pointerDown && !wasFocusedAtMousedown) {
    const el = nativeInput();
    if (el && el.selectionStart === el.selectionEnd) el.select();
  }
  pointerDown = false;
}

onMounted(() => {
  rootEl = (inputRef.value?.$el as HTMLElement | undefined) ?? null;
  rootEl?.addEventListener('mousedown', handleRootMousedown);
  rootEl?.addEventListener('mouseup', handleRootMouseup);
});

onBeforeUnmount(() => {
  rootEl?.removeEventListener('mousedown', handleRootMousedown);
  rootEl?.removeEventListener('mouseup', handleRootMouseup);
  rootEl = null;
});

// 边界 props 一次性 dev 校验（字面量传参，非响应式场景够用；非法值运行期天然被忽略）
if (import.meta.env.DEV) {
  for (const [label, bound] of [['min', props.min], ['max', props.max]] as const) {
    if (bound != null && !isValidMoneyBound(bound, props.precision)) {
      console.warn(`[MoneyInput] ${label} 须为 ≤${props.precision} 位小数的 canonical 文本，已忽略钳制: ${bound}`);
    }
  }
  if (
    props.min != null &&
    props.max != null &&
    isValidMoneyBound(props.min, props.precision) &&
    isValidMoneyBound(props.max, props.precision) &&
    !isMinLteMax(props.min, props.max)
  ) {
    console.warn(`[MoneyInput] min (${props.min}) > max (${props.max})，钳制将始终落在 max`);
  }
}

// 输入期：净化后回写状态；无论是否 emit 都强制对齐原生 input
function onInput(v: string) {
  const s = sanitizeMoneyInput(v);
  if (s !== (props.modelValue ?? '')) emit('update:modelValue', s);
  void syncDom();
}

// 受控回写：Vue 只在 prop 变化时 patch 原生 input，"净化结果 === 当前状态"的输入
// （如空状态上粘贴纯字母）不触发重渲染，必须手动对齐 DOM
async function syncDom() {
  await nextTick();
  const want = props.modelValue ?? '';
  const el = nativeInput();
  if (el && el.value !== want) el.value = want;
}

// naive 未在公开类型上声明 inputElRef，实例代理实际可达（setup 返回）；
// $el.querySelector 兜底在 naive 结构变化时（inputElRef 消失且根下出现多个 input，
// 如 prefix 插槽放了输入控件）可能选错节点——升级 naive 后若归一未生效，先核对此处
function nativeInput(): HTMLInputElement | null {
  const inst = inputRef.value as unknown as { inputElRef?: HTMLInputElement; $el?: HTMLElement } | null;
  if (inst?.inputElRef) return inst.inputElRef;
  return inst?.$el?.querySelector('input') ?? null;
}

function onBlur(e: FocusEvent) {
  const next = normalizeMoneyBlurValue(props.modelValue ?? '', {
    precision: props.precision,
    min: props.min,
    max: props.max,
  });
  if (next !== null) emit('update:modelValue', next);
  emit('blur', e);
}

// 焦点句柄（AG Grid 行内单元格"焦点跳数量"等场景用）
function focus() {
  inputRef.value?.focus();
}

defineExpose({ focus });
</script>

<template>
  <n-input
    ref="inputRef"
    :value="modelValue ?? ''"
    :placeholder="placeholder"
    :disabled="disabled"
    :readonly="readonly"
    :clearable="clearable"
    :size="size"
    :input-props="{ inputmode: 'decimal', ...inputProps }"
    @update:value="onInput"
    @blur="onBlur"
    @focus="handleFocus"
  />
</template>
