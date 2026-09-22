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
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
import StatStrip from '@/components/ui/StatStrip.vue';
import { money } from '@/utils/format';
import { moneyToNumber } from '@/utils/money';
import { usePermission } from '@/composables/use-permission';

// 按需注册 echarts 模块（全量注册会显著增大包体）
use([CanvasRenderer, LineChart, GridComponent, TooltipComponent]);

/** 今日最新销售单行类型（report/dashboard latestOrders 元素） */
interface LatestOrder {
  id: number;
  orderNo: string;
  customerName: string | null;
  totalAmount: string;
  createdAt: string;
}

/** 仪表盘（3.7）：指标卡 + 待办提醒 + 近 30 天销售趋势 + 今日最新销售单（M6） */
const router = useRouter();
const { has } = usePermission();
const canSeeProfit = has('report.profit');

const { data: dashData } = useQuery({
  queryKey: ['report', 'dashboard'],
  queryFn: () => reportApi.dashboard({}),
  refetchInterval: 60_000,
});
const d = dashData;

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
        data: d.value.trend30d.map((t) => moneyToNumber(t.amount)), // 仅图表展示终点转 number（money.md）
        smooth: true,
        showSymbol: false,
        areaStyle: { opacity: 0.12 },
      },
    ],
  };
});

// 关键数据条（对标智慧记"关键数据"）：今日/本月销售额与毛利、今日采购额
const keyStats = computed(() => [
  { label: '今日销售额', value: money(d.value?.todaySales ?? 0) },
  ...(canSeeProfit ? [{ label: '今日毛利', value: money(d.value?.todayProfit ?? 0) }] : []),
  { label: '本月销售额', value: money(d.value?.monthSales ?? 0) },
  ...(canSeeProfit ? [{ label: '本月毛利', value: money(d.value?.monthProfit ?? 0) }] : []),
  { label: '今日采购额', value: money(d.value?.purchaseToday ?? 0) },
]);

// 常用功能快捷入口（对标智慧记工作台"常用功能"）
const quickLinks = [
  { label: '销售开单', path: '/sale/pos' },
  { label: '采购开单', path: '/purchase/create' },
  { label: '商品列表', path: '/product/list' },
  { label: '库存查询', path: '/inventory/stock' },
  { label: '收付款', path: '/fund/records' },
  { label: '客户', path: '/customer' },
];

const todos = computed<Array<{ label: string; count: number; path: string }>>(() => [
  { label: '待出库销售单', count: d.value?.pendingDeliveryCount ?? 0, path: '/sale/list' },
  { label: '库存预警商品', count: d.value?.warningCount ?? 0, path: '/inventory/warning' },
  { label: '在途超期采购单', count: d.value?.overduePoCount ?? 0, path: '/purchase/list' },
]);

function go(path?: string) {
  if (path) void router.push(path);
}

const latestColumns: DataTableColumn<LatestOrder>[] = [
  { field: 'orderNo', headerName: '单号', width: 180 },
  {
    field: 'customerName',
    headerName: '客户',
    flex: 1,
    minWidth: 120,
    valueFormatter: (p) => p.value ?? '散客',
  },
  { field: 'totalAmount', headerName: '金额', width: 120, valueFormatter: (p) => money(p.value) },
  { field: 'createdAt', headerName: '出库时间', width: 180 },
];
</script>

<template>
  <n-scrollbar class="h-full">
    <div class="px-[20px] pt-[20px] pb-[32px]">
      <n-card
        size="small"
        title="关键数据"
        style="margin-bottom: 16px"
      >
        <stat-strip :items="keyStats" />
      </n-card>

      <n-card
        size="small"
        title="常用功能"
        style="margin-bottom: 16px"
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
        style="margin-bottom: 16px"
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
              style="cursor: pointer"
              @click="go(t.path)"
            >
              <span style="color: rgba(0, 0, 0, 0.45); font-size: 14px">{{ t.label }}</span>
              <div :style="{ fontSize: '22px', fontWeight: 700, color: t.count > 0 ? '#fa541c' : '#52c41a' }">
                {{ t.count }}
              </div>
            </n-card>
          </n-grid-item>
          <n-grid-item>
            <n-card
              size="small"
              hoverable
              style="cursor: pointer"
              @click="go('/fund/receivable')"
            >
              <span style="color: rgba(0, 0, 0, 0.45); font-size: 14px">应收账款总额</span>
              <div style="font-size: 20px; font-weight: 700">
                {{ money(d?.receivableTotal ?? 0) }}
              </div>
              <span style="color: rgba(0, 0, 0, 0.45); font-size: 14px">
                应付：{{ money(d?.payableTotal ?? 0) }}
              </span>
            </n-card>
          </n-grid-item>
        </n-grid>
      </n-card>

      <n-card
        size="small"
        title="近 30 天销售趋势"
        style="margin-bottom: 16px"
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
        style="margin-top: 16px"
      >
        <data-table
          row-key="id"
          size="small"
          :grid-options="{ domLayout: 'autoHeight' }"
          :columns="latestColumns"
          :row-data="d?.latestOrders ?? []"
          empty-text="今日暂无出库单"
        />
      </n-card>
    </div>
  </n-scrollbar>
</template>
