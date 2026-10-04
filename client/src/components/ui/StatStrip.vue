defineOptions({ name: 'StatStrip' });

<script setup lang="ts">
// 汇总指标条（对标智慧记"关键数据/实际库存"条）：横向均分、竖线分隔
export interface StatStripItem {
  label: string;
  value: string;
  /** 次要说明（如"昨日 xxx"） */
  sub?: string;
}
defineProps<{ items: StatStripItem[] }>();
</script>

<template>
  <div class="flex items-stretch justify-around py-[16px]">
    <div
      v-for="(it, i) in items"
      :key="it.label"
      class="flex flex-col items-center gap-[6px] px-[24px]"
      :class="i > 0 ? 'border-l border-zinc-200' : undefined"
    >
      <span class="text-[14px] text-zinc-500">{{ it.label }}</span>
      <span class="text-[22px] font-semibold leading-none tabular-nums">{{ it.value }}</span>
      <span
        v-if="it.sub"
        class="text-[12px] text-zinc-400"
      >{{ it.sub }}</span>
    </div>
  </div>
</template>
