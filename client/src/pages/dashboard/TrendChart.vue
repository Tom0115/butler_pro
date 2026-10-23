<script setup lang="ts">
import { use } from 'echarts/core';
import { CanvasRenderer } from 'echarts/renderers';
import { LineChart } from 'echarts/charts';
import { GridComponent, TooltipComponent } from 'echarts/components';
import VChart from 'vue-echarts';
import { semantic } from '@/styles/tokens';
import { moneyToNumber } from '@/utils/money';

// 按需注册 echarts 模块（全量注册会显著增大包体）。
// 2026-10-23 P2：整块 echarts 从 Dashboard 抽出成独立 chunk——它只在这里被用到，
// 首屏不必为「登录后可能不点的图表」付 511 kB（gz 174 kB）
use([CanvasRenderer, LineChart, GridComponent, TooltipComponent]);

const props = defineProps<{
  points: ReadonlyArray<{ date: string; amount: string }>;
}>();

// 图表主色单源 --bp-primary：canvas 渲染不吃 CSS var，运行时从 :root 读取
// （tokens.ts 改色自动跟随；注入异常时兜底 tokens 同值）
const themePrimary =
  getComputedStyle(document.documentElement).getPropertyValue('--bp-primary').trim() || semantic.primary;

const trendOption = computed(() => ({
  grid: { left: 50, right: 20, top: 30, bottom: 30 },
  xAxis: { type: 'category', data: props.points.map((t) => t.date.slice(5)) },
  yAxis: { type: 'value' },
  tooltip: { trigger: 'axis' },
  series: [
    {
      type: 'line',
      name: '销售额',
      color: themePrimary,
      data: props.points.map((t) => moneyToNumber(t.amount)), // 仅图表展示终点转 number（money.md）
      smooth: true,
      showSymbol: false,
      areaStyle: { opacity: 0.12 },
    },
  ],
}));
</script>

<template>
  <!-- 高度写死在组件内：异步加载期间与加载后占位一致，不推动下方区块 -->
  <v-chart
    :option="trendOption"
    autoresize
    style="height: 260px"
  />
</template>
