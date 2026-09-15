<script setup lang="ts">
import { NSelect } from 'naive-ui';
import type { PaymentMethod } from '@butler/api-contracts';
defineOptions({ name: 'PaymentMethodSelect' });

/** 支付方式选项（保持与各单据页原有顺序/文案一致；credit 语义按场景区分） */
const BASE_OPTIONS: Array<{ value: PaymentMethod; label: string }> = [
  { value: 'cash', label: '现金' },
  { value: 'wechat', label: '微信' },
  { value: 'alipay', label: '支付宝' },
  { value: 'bank', label: '银行转账' },
  { value: 'credit', label: '赊账' },
];

const props = withDefaults(
  defineProps<{
    value?: PaymentMethod;
    /** credit（赊账）选项语义：default=赊账（销售开单/编辑）；offset=冲减应收（退换差价）；exclude=不含（收付流水） */
    credit?: 'default' | 'offset' | 'exclude';
    placeholder?: string;
  }>(),
  { credit: 'default' },
);

const emit = defineEmits<{ 'update:value': [value: PaymentMethod] }>();

const options = computed(() =>
  BASE_OPTIONS.filter((o) => o.value !== 'credit' || props.credit !== 'exclude').map((o) =>
    o.value === 'credit' && props.credit === 'offset' ? { ...o, label: '冲减应收' } : o,
  ),
);
</script>

<template>
  <n-select
    :value="value ?? null"
    :placeholder="placeholder"
    :options="options"
    @update:value="(v: PaymentMethod | null) => v && emit('update:value', v)"
  />
</template>
