<script setup lang="ts">
import { computed } from 'vue';

defineOptions({ name: 'FieldRow' });

// 通用字段行（2026-09-27 以 FieldLine 诞生，2026-09-28 更名 FieldRow——Row 是布局
// 本词（grid/table row），Line 属文本域；命名意图与语义契约见同目录 README）：
// 左 label · 右插槽任意内容，labelWidth 指定标签列宽（number 按 px、string 原样，缺省标签自然宽）。
// 只管布局不管样式——组件不预设任何字号/颜色/字重，排版语义（表单行小字灰、账单行
// 14px、应收大字 28px…）全部由调用方 class 自带，同一基元才能同时服务输入行与展示行。
// 对齐 align 三态：center 兜底任意内容；baseline 文字对文字（应收大字行标签贴数字
// 基线）；start 多行内容顶对齐。槽位子项按 8px 横排可换行（一行放输入 + 按钮组 /
// 输入 + 提示的场景免再包一层）；label 超出列宽截断并以 title 供全文。
// labelAlign 水平两态（2026-10-07）：left 左缘成列（宽表单、标签列独占视觉轴）/
// right 右缘贴控件列（行内并排条件组的通行式，antd 水平表单同款）——需配
// labelWidth 才有对齐轴，自然宽时两态等效。刻意的非目标：required/校验/冒号
// （表单机械归 n-form-item）、控件宽度与颜色字号（只管布局）——见 README 取舍。
// ⚠ 自适应横排语境的固有宽度盲区：wrap 容器 max-content 只算最宽子项——并排子项
// 须自行包成 nowrap 组（README 分组约定；首案例 = Pos 客户行选择器+欠款字样）。
// 表单校验语义不在此（无 n-form 联动、无 feedback 空间）——要校验的表单仍走 n-form-item
const props = withDefaults(
  defineProps<{
    /** 左侧标签文本 */
    label: string;
    /** 标签列宽：number 按 px，string 原样（'84px' / '8em' / '20%'）；缺省 = 自然宽 */
    labelWidth?: number | string;
    /** 标签列水平对齐：left 左缘成列（默认）/ right 右缘贴控件列；需配 label-width */
    labelAlign?: 'left' | 'right';
    /** 行内纵向对齐：center（默认，控件行兜底）/ baseline（文字基线，大数字展示行）/ start（多行内容） */
    align?: 'center' | 'baseline' | 'start';
  }>(),
  { labelWidth: undefined, labelAlign: 'left', align: 'center' },
);

// 静态三态映射（胜于三元嵌套）：字面量齐备，Tailwind 扫描可生成
const ALIGN_CLASS = {
  center: 'items-center',
  baseline: 'items-baseline',
  start: 'items-start',
} as const;

const LABEL_ALIGN_CLASS = {
  left: 'text-left',
  right: 'text-right',
} as const;

const labelStyle = computed(() => {
  const w = props.labelWidth;
  if (w == null) return undefined;
  return { width: typeof w === 'number' ? `${w}px` : w };
});
</script>

<template>
  <div
    class="flex min-w-0"
    :class="ALIGN_CLASS[align]"
  >
    <span
      class="flex-none truncate pr-3"
      :class="LABEL_ALIGN_CLASS[labelAlign]"
      :style="labelStyle"
      :title="label"
    >
      {{ label }}
    </span>
    <div class="min-w-0 flex flex-1 flex-wrap items-center gap-x-2 gap-y-3">
      <slot />
    </div>
  </div>
</template>
