<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { NInput } from 'naive-ui';
import { normalizeMoneyBlurValue, sanitizeMoneyInput } from '@/utils/money-input';

defineOptions({ name: 'MoneyInput' });

// 金额/数量输入统一组件（表单单格场景；开单/明细录入一律 EntryTable）：
// - 受控值为字符串文本，出参恒为 string（空即 ''，null 入参兼容显示为空）
// - 输入期净化：全角数字/千分位逗号/杂字符收敛为打字中间态，净化有变化时内联写回
//   原生 input——DOM 与状态永不失同步（粘贴/IME 提交的垃圾值不会"看着改了实际没改"）
// - 失焦归一：half-up 舍入 → min/max 钳制 → -0 归一；无数字的中间态归一为空串，
//   全程不抛异常（'.'、'-.' 停留失焦即清空，不会炸进 ErrorBoundary）
// - 聚焦全选（地址栏模式）：任何方式聚焦都全选——跳格/键盘 Tab/程序化 focus() 在 focus 事件内
//   立即全选，鼠标/触屏点击在 mouseup 时全选（focus 时选会被随后的 mouseup 塌缩回点击处，表现为
//   "闪一下就没"）；直接打字即覆盖旧值。全选态内再点击一次 → 塌缩为光标定位（微调某一位走这里，
//   已聚焦的格子不会再触发 focus 事件，浏览器原生行为）；拖选范围/双击选词原生手势不受影响
// - 页面禁止直接用 n-input-number 承载金额（其值为 number，违反 strict string 铁律）
const props = withDefaults(
  defineProps<{
    // 字符串文本；null/undefined 视为空
    modelValue?: string | null;
    placeholder?: string;
    disabled?: boolean;
    readonly?: boolean;
    // 失焦归一的小数位（金额/数量 2，成本 4）
    precision?: number;
    // 失焦钳制下限（canonical 文本，≤precision 位小数；非法值忽略钳制）
    min?: string;
    // 失焦钳制上限（canonical 文本，≤precision 位小数；非法值忽略钳制）
    max?: string;
    size?: 'small' | 'medium' | 'large';
  }>(),
  { precision: 2 },
);

const emit = defineEmits<{ 'update:modelValue': [value: string] }>();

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

// 输入期：净化后回写状态；净化有变化时立即对齐原生 input（与 EntryTable 同款内联写回，
// 合法态恒等零干扰、光标不跳；垃圾粘贴不再以原文停留）
function onInput(v: string) {
  const s = sanitizeMoneyInput(v);
  // 纯非法字符击键（如全选后敲字母）：拒绝本次输入、恢复模型值——"本格只认数字"的标准反馈，
  // 已有值不会被打字误伤清空；显式删除到空（v === ''）是明确意图，不受影响
  if (s === '' && v !== '') {
    const el = nativeInput();
    const want = props.modelValue ?? '';
    if (el && el.value !== want) el.value = want;
    return;
  }
  if (s !== (props.modelValue ?? '')) emit('update:modelValue', s);
  const el = nativeInput();
  if (el && el.value !== s) el.value = s;
}

// naive 未在公开类型上声明 inputElRef，实例代理实际可达（setup 返回）；
// $el.querySelector 兜底在 naive 结构变化时（inputElRef 消失且根下出现多个 input，
// 如 prefix 插槽放了输入控件）可能选错节点——升级 naive 后若归一未生效，先核对此处
function nativeInput(): HTMLInputElement | null {
  const inst = inputRef.value as unknown as { inputElRef?: HTMLInputElement; $el?: HTMLElement } | null;
  if (inst?.inputElRef) return inst.inputElRef;
  return inst?.$el?.querySelector('input') ?? null;
}

function onBlur() {
  const next = normalizeMoneyBlurValue(props.modelValue ?? '', {
    precision: props.precision,
    min: props.min,
    max: props.max,
  });
  if (next !== null) emit('update:modelValue', next);
}

// 焦点句柄：目前仅 sale/Edit 的 AG Grid 键盘流（选中商品跳数量格）在用——该页迁移 EntryTable 后可随删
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
    :size="size"
    :input-props="{ inputmode: 'decimal' }"
    @update:value="onInput"
    @blur="onBlur"
    @focus="handleFocus"
  />
</template>
