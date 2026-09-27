<script setup lang="ts">
import { NRadioButton, NRadioGroup, NSelect } from 'naive-ui';
import { ORDER_SETTLE_METHODS, PAYMENT_METHOD_NAMES, type OrderSettleMethod } from '@butler/api-contracts';
defineOptions({ name: 'PaymentMethodSelect' });

// 结算方式二态（2026-09-27 渠道标签退役）：现结（收到钱不问渠道，文案随 PAYMENT_METHOD_NAMES）
// / 赊账；微信/支付宝/银行为历史存量值仅展示（列表/打印走 PAYMENT_METHOD_NAMES），输入侧不再提供
const props = withDefaults(
  defineProps<{
    value?: OrderSettleMethod;
    /** credit 选项文案：default=赊账（销售开单/编辑）；offset=冲减应收（退换差价，不动钱） */
    credit?: 'default' | 'offset';
    placeholder?: string;
    /** 平铺分段单选（收银台形态，开单结算区）：高频选择一点即切，替代下拉 */
    segmented?: boolean;
  }>(),
  { credit: 'default', segmented: false },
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
    v-if="!segmented"
    :value="value ?? null"
    :placeholder="placeholder"
    :options="options"
    @update:value="(v: OrderSettleMethod | null) => v && emit('update:value', v)"
  />
  <n-radio-group
    v-else
    :value="value ?? 'cash'"
    @update:value="(v: string | number | boolean) => emit('update:value', v as OrderSettleMethod)"
  >
    <n-radio-button
      v-for="o in options"
      :key="o.value"
      :value="o.value"
      :label="o.label"
    />
  </n-radio-group>
</template>
