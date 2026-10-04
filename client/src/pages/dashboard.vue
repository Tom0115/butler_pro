<script setup lang="ts">
defineOptions({ name: 'Dashboard' });
import { NButton, NCard, NGrid, NGridItem, NScrollbar } from 'naive-ui';
import { useQuery } from '@tanstack/vue-query';
import { use } from 'echarts/core';
import { CanvasRenderer } from 'echarts/renderers';
import { LineChart } from 'echarts/charts';
import { GridComponent, TooltipComponent } from 'echarts/components';
import VChart from 'vue-echarts';
import { reportApi } from '@/api/report';
import { semantic } from '@/styles/tokens';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn } from '@/components/ui/pro-table';
import StatStrip from '@/components/ui/StatStrip.vue';
import { money } from '@/utils/format';
import { moneyToNumber } from '@/utils/money';

// 按需注册 echarts 模块（全量注册会显著增大包体）
use([CanvasRenderer, LineChart, GridComponent, TooltipComponent]);

/** 仪表盘（3.7）：指标卡 + 待办提醒 + 近 30 天销售趋势 + 今日最新销售单。
 *  2026-10-04 精简：毛利/采购额/逾期采购/应收应付随采购域、资金域与成本体系退役。 */
const router = useRouter();

const { data: dashData } = useQuery({
  queryKey: ['report', 'dashboard'],
  queryFn: () => reportApi.dashboard({}),
  refetchInterval: 60_000,
});
const d = dashData;

// 图表主色单源 --bp-primary：canvas 渲染不吃 CSS var，运行时从 :root 读取
// （tokens.ts 改色自动跟随；注入异常时兜底 tokens 同值）
const themePrimary = getComputedStyle(document.documentElement).getPropertyValue('--bp-primary').trim() || semantic.primary;

const trendOption = computed(() => {
  if (!d.value) return {};
  return {
    grid: { left: 50, right: 20, top: 30, bottom: 30 },
    xAxis: { type: 'category', data: d.value.trend30d.map((t) => t.date.slice(5)) },
    yAxis: { type: 'value' },
    tooltip: { trigger: 'axis' },
    series: [
      {
        type: 'line',
        name: '销售额',
        color: themePrimary,
        data: d.value.trend30d.map((t) => moneyToNumber(t.amount)), // 仅图表展示终点转 number（money.md）
        smooth: true,
        showSymbol: false,
        areaStyle: { opacity: 0.12 },
      },
    ],
  };
});

// 关键数据条（对标智慧记"关键数据"）：今日/本月销售额
const keyStats = computed(() => [
  { label: '今日销售额', value: money(d.value?.todaySales ?? 0) },
  { label: '本月销售额', value: money(d.value?.monthSales ?? 0) },
]);

// 常用功能快捷入口（对标智慧记工作台"常用功能"）
const quickLinks = [
  { label: '销售开单', path: '/sale/pos' },
  { label: '商品列表', path: '/product/list' },
  { label: '库存查询', path: '/inventory/stock' },
  { label: '客户', path: '/customer' },
];

const todos = computed<Array<{ label: string; count: number; path: string }>>(() => [
  { label: '库存预警商品', count: d.value?.warningCount ?? 0, path: '/inventory/warning' },
]);

function go(path?: string) {
  if (path) void router.push(path);
}

const latestColumns: ProColumn[] = [
  { key: 'orderNo', title: '单号', width: 180 },
  {
    key: 'customerName',
    title: '客户',
    minWidth: 120,
    format: (row) => String(row.customerName ?? '散客'),
  },
  { key: 'totalAmount', title: '金额', width: 120, align: 'right', format: (row) => money(row.totalAmount as string) },
  { key: 'createdAt', title: '出库时间', width: 180 },
];
</script>

<template>
  <n-scrollbar class="h-full">
    <div class="flex flex-col gap-[16px] px-[20px] pt-[20px] pb-[32px]">
      <n-card
        size="small"
        title="关键数据"
      >
        <stat-strip :items="keyStats" />
      </n-card>

      <n-card
        size="small"
        title="常用功能"
      >
        <div class="flex flex-wrap gap-[12px]">
          <n-button
            v-for="l in quickLinks"
            :key="l.path"
            @click="go(l.path)"
          >
            {{ l.label }}
          </n-button>
        </div>
      </n-card>

      <n-card
        size="small"
        title="待办提醒"
      >
        <n-grid
          :cols="4"
          :x-gap="16"
          :y-gap="16"
        >
          <n-grid-item
            v-for="t in todos"
            :key="t.label"
          >
            <n-card
              size="small"
              hoverable
              class="cursor-pointer"
              @click="go(t.path)"
            >
              <span class="text-base text-zinc-500">{{ t.label }}</span>
              <div
                class="text-2xl font-bold leading-tight tabular-nums"
                :class="t.count > 0 ? 'text-warning' : 'text-success'"
              >
                {{ t.count }}
              </div>
            </n-card>
          </n-grid-item>
        </n-grid>
      </n-card>

      <n-card
        size="small"
        title="近 30 天销售趋势"
      >
        <v-chart
          :option="trendOption"
          autoresize
          style="height: 260px"
        />
      </n-card>

      <n-card
        size="small"
        title="今日最新销售单"
      >
        <!-- 迷你表（autoHeight 已随 AG Grid 退役）：定高容器内 ProTable 自持滚动 -->
        <div class="h-[240px]">
          <pro-table
            row-key="id"
            caption="今日最新销售单"
            :columns="latestColumns"
            :data="d?.latestOrders ?? []"
            empty="今日暂无出库单"
          />
        </div>
      </n-card>
    </div>
  </n-scrollbar>
</template>
