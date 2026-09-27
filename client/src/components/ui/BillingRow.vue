<script setup lang="ts">
// 账单行（2026-09-26，结算区/结算弹窗共用）：label 左 · 金额紧随其后的只读展示行。
// 布局演进：不用 justify-between 右挂——宽容器下金额被甩到最右端、视线横跨整行；
// 改为标签固定列宽（min-w 84px 容 6 个汉字）+ 金额纵向对齐紧随，眼睛不跑偏、
// 金额列仍可竖向扫读。只管布局不管格式化——value 传 money() 已格式化文本；
// tabular-nums 统一小数点对齐；tone=minus 自动加减号前缀（− U+2212）。
// "label + 输入控件"的表单场景不归这里——那是 n-form-item 的地盘
defineOptions({ name: 'BillingRow' });

withDefaults(
  defineProps<{
    label: string;
    /** 金额文本（调用方经 money() 格式化后传入） */
    value: string;
    /** sm 其中子行（小字）/ md 常规行 / xl 核心焦点行（应收大字） */
    size?: 'sm' | 'md' | 'xl';
    /** normal 常规 / minus 减项（前置 −）/ strong 金额加粗强调 */
    tone?: 'normal' | 'minus' | 'strong';
    /** "其中"子行缩进（配合 size=sm） */
    indent?: boolean;
  }>(),
  { size: 'md', tone: 'normal', indent: false },
);
</script>

<template>
  <div
    class="flex items-baseline gap-[12px]"
    :class="[
      size === 'sm' && 'text-[12px] leading-[1.5] text-black/45',
      size === 'md' && 'text-[14px] text-black/65',
      size === 'xl' && 'text-[15px] font-medium text-black/80',
      indent && 'pl-[12px]',
    ]"
  >
    <span class="min-w-[84px] flex-none">{{ label }}</span>
    <span
      class="tabular-nums"
      :class="[
        size === 'xl' && 'text-[28px] font-semibold leading-[1.2] text-black/88',
        tone === 'strong' && size !== 'xl' && 'font-semibold text-black/80',
      ]"
    >{{ tone === 'minus' ? `− ${value}` : value }}</span>
  </div>
</template>
