<script setup lang="ts">
import Decimal from 'decimal.js';
import { NInput } from 'naive-ui';
defineOptions({ name: 'MoneyInput' });

/**
 * 金额/数量输入统一组件（9.10 strict string 契约的输入面）：
 * - 受控值为字符串文本，输入期原样透传（1~2 位小数均可，与契约 moneySchema 一致）
 * - 失焦归一：按 precision 四舍五入补齐位宽、按 min/max 钳制（half-up，与服务端同口径）
 * - 页面禁止直接用 n-input-number 承载金额（其值为 number，违反 strict string 铁律）
 */
const props = withDefaults(
  defineProps<{
    /** 字符串文本；null/undefined 视为空 */
    modelValue?: string | null;
    placeholder?: string;
    disabled?: boolean;
    readonly?: boolean;
    clearable?: boolean;
    /** 失焦归一的小数位（金额/数量 2，成本 4） */
    precision?: number;
    /** 失焦钳制下限（canonical 文本） */
    min?: string;
    /** 失焦钳制上限（canonical 文本） */
    max?: string;
    size?: 'small' | 'medium' | 'large';
    inputProps?: Record<string, unknown>;
  }>(),
  { precision: 2 },
);

const emit = defineEmits<{ 'update:modelValue': [value: string] }>();

const MoneyDecimal = Decimal.clone({ precision: 50, rounding: Decimal.ROUND_HALF_UP });
// 输入中间态放行：数字、单个小数点、可选负号
const TYPING_PATTERN = /^-?\d*(\.\d*)?$/;

function onInput(v: string) {
  if (v === '' || TYPING_PATTERN.test(v)) {
    emit('update:modelValue', v);
  }
}

function onBlur() {
  const raw = props.modelValue;
  if (raw == null || raw === '' || raw === '-' || !TYPING_PATTERN.test(raw)) return;
  let value = new MoneyDecimal(raw);
  if (props.min != null && value.lt(new MoneyDecimal(props.min))) {
    value = new MoneyDecimal(props.min);
  }
  if (props.max != null && value.gt(new MoneyDecimal(props.max))) {
    value = new MoneyDecimal(props.max);
  }
  const text = value.toDecimalPlaces(props.precision, Decimal.ROUND_HALF_UP).toFixed(props.precision);
  if (text !== raw) emit('update:modelValue', text);
}

const inputRef = ref<InstanceType<typeof NInput> | null>(null);

/** 焦点句柄（AG Grid 行内单元格"焦点跳数量"等场景用） */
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
  />
</template>
