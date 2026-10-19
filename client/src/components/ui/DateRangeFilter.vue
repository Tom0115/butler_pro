<script setup lang="ts">
import { NDatePicker } from 'naive-ui';
import FieldRow from '@/components/ui/field-row/FieldRow.vue';

defineOptions({ name: 'DateRangeFilter' });

/**
 * 日期区间筛选：field-row + NDatePicker 的唯一实现，把 naive 的
 * formatted-value / value-format / formatted-value-format 三件套收在一处
 * （token 是小写 yyyy，写错不报错但值错，见坑 ⑳）。
 * 只承载控件与布局；清空/选择后的 setPage(1) 等行为由页面在 update:value 里接线。
 */
const props = withDefaults(
  defineProps<{
    value: [string, string] | null;
    /** 传了才渲染 field-row；不传 = 裸日期控件（页头横排场景） */
    label?: string;
    /** 缺省 = field-row 标签自然宽 */
    labelWidth?: number | string;
    width?: number;
    clearable?: boolean;
    disabled?: boolean;
  }>(),
  {
    label: undefined,
    labelWidth: undefined,
    width: 260,
    clearable: true,
    disabled: false,
  },
);

const emit = defineEmits<{ 'update:value': [value: [string, string] | null] }>();

const widthStyle = computed(() => ({ width: `${props.width}px` }));

function onUpdate(value: [string, string] | null) {
  emit('update:value', value);
}
</script>

<template>
  <field-row
    v-if="label"
    :label="label"
    :label-width="labelWidth"
    label-align="right"
    class="text-muted"
  >
    <n-date-picker
      :formatted-value="value"
      type="daterange"
      :clearable="clearable"
      :disabled="disabled"
      :style="widthStyle"
      value-format="yyyy-MM-dd"
      formatted-value-format="yyyy-MM-dd"
      @update:formatted-value="onUpdate"
    />
    <slot />
  </field-row>
  <n-date-picker
    v-else
    :formatted-value="value"
    type="daterange"
    :clearable="clearable"
    :disabled="disabled"
    :style="widthStyle"
    value-format="yyyy-MM-dd"
    formatted-value-format="yyyy-MM-dd"
    @update:formatted-value="onUpdate"
  />
</template>
