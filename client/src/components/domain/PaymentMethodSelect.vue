<script setup lang="ts">
import { NSelect } from 'naive-ui';
import { ORDER_SETTLE_METHODS, PAYMENT_METHOD_NAMES, type OrderSettleMethod } from '@butler/api-contracts';
defineOptions({ name: 'PaymentMethodSelect' });

// 结算方式下拉（2026-09-27 渠道标签退役；同日收银台分段形态退役——开单结算区
// 改下拉内联实收行）。现结（收到钱不问渠道，文案随 PAYMENT_METHOD_NAMES）/ 赊账；
// 微信/支付宝/银行为历史存量值仅展示（列表/打印走 PAYMENT_METHOD_NAMES），输入侧不再提供
const props = withDefaults(
  defineProps<{
    value?: OrderSettleMethod;
    /** credit 选项文案：default=赊账（销售开单/编辑）；offset=冲减应收（退换差价，不动钱） */
    credit?: 'default' | 'offset';
    placeholder?: string;
  }>(),
  { credit: 'default' },
);

const emit = defineEmits<{ 'update:value': [value: OrderSettleMethod] }>();

const options = computed(() =>
  ORDER_SETTLE_METHODS.map((value) => ({
    value,
    label: value === 'credit' && props.credit === 'offset' ? '冲减应收' : PAYMENT_METHOD_NAMES[value],
  })),
);
</script>

<template>
  <n-select
    :value="value ?? null"
    :placeholder="placeholder"
    :options="options"
    @update:value="(v: OrderSettleMethod | null) => v && emit('update:value', v)"
  />
</template>
