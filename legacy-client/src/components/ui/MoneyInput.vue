<script setup lang="ts">
import { ref } from 'vue';
import { NInput } from 'naive-ui';
import { normalizeMoneyBlurValue, sanitizeMoneyInput } from '@/utils/money-input';
import { useSelectAllOnFocus } from '@/components/ui/use-select-all-on-focus';

defineOptions({ name: 'MoneyInput' });

// 金额/数量输入统一组件（表单单格场景；开单/明细录入一律 EntryTable）：
// - 受控值为字符串文本，出参恒为 string（空即 ''，null 入参兼容显示为空）
// - 输入期净化：全角数字/千分位逗号/杂字符收敛为打字中间态，净化有变化时内联写回
//   原生 input——DOM 与状态永不失同步（粘贴/IME 提交的垃圾值不会"看着改了实际没改"）
// - 失焦归一：half-up 舍入 → min/max 钳制 → -0 归一；无数字的中间态归一为空串，
//   全程不抛异常（'.'、'-.' 停留失焦即清空，不会炸进 ErrorBoundary）
// - 聚焦全选（地址栏模式，实现单源 use-select-all-on-focus）：任何方式聚焦都全选——跳格/
//   键盘 Tab/程序化 focus() 在 focus 事件内立即全选，鼠标/触屏点击在 mouseup 时全选（focus
//   时选会被随后的 mouseup 塌缩回点击处，表现为"闪一下就没"）；直接打字即覆盖旧值。全选态内
//   再点击一次 → 塌缩为光标定位（微调某一位走这里，已聚焦的格子不会再触发 focus 事件，
//   浏览器原生行为）；拖选范围/双击选词原生手势不受影响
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
  {
    modelValue: undefined,
    placeholder: undefined,
    min: undefined,
    max: undefined,
    size: 'medium',
    precision: 2,
  },
);

const emit = defineEmits<{ 'update:modelValue': [value: string] }>();

const inputRef = ref<InstanceType<typeof NInput> | null>(null);

// 聚焦全选（地址栏模式，2026-10-06 起单源抽至 use-select-all-on-focus，与弹层输入共用）；
// nativeInput 同时供输入期内联回写用
const { handleFocus, nativeInput } = useSelectAllOnFocus(inputRef);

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
