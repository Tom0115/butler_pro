<script setup lang="ts">
defineOptions({ name: 'Dashboard' });
import { NButton, NScrollbar } from 'naive-ui';
import { useQuery } from '@tanstack/vue-query';
import { reportApi } from '@/api/report';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn } from '@/components/ui/pro-table';
import StatStrip from '@/components/ui/StatStrip.vue';
import { money } from '@/utils/format';

// 趋势图是 echarts（511 kB / gz 174 kB），全仓只此一处消费且是登录后落地页——
// 异步加载成独立 chunk，首屏不必为它付体积（2026-10-23 P2）
const TrendChart = defineAsyncComponent(() => import('./dashboard/TrendChart.vue'));

/** 仪表盘（3.7）：指标卡 + 待办提醒 + 近 30 天销售趋势 + 今日最新销售单。
 *  不含：毛利/成本分析/采购额/应收应付（成本体系不做；应收在资金域客户往来账，不在仪表盘）。 */
const router = useRouter();

const { data: dashData } = useQuery({
  queryKey: ['report', 'dashboard'],
  queryFn: () => reportApi.dashboard({}),
  refetchInterval: 60_000,
});
const d = dashData;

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
  // 库存预警页已下线（2026-10-11）：跳实时库存深链预载「预警中」筛选（负/低/高并集，
  // 与计数口径低+高基本对齐）
  { label: '库存预警商品', count: d.value?.warningCount ?? 0, path: '/inventory/stock?warning=warned' },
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
  <!-- rail 外挂同壳类统一（2026-10-08）：悬挂出岛外 8px 贴窗口灰缝 -->
  <n-scrollbar
    class="h-full"
    :vertical-rail-style="{ right: '-8px' }"
  >
    <!-- 卡片 = shadcn Card 配方（2026-10-05 用户点名对齐）：rounded-xl + border +
         py-24 + 区块 px-24 + 标题/内容 gap-24，无分隔线的留白驱动层次；
         阴影规则（同日用户走查"阴影太重"定稿）：岛内嵌套面不带 shadow（岛 = 全站唯一
         浮层，多层堆叠显重），瓦片悬停微升 shadow-sm（elevation on demand） -->
    <div class="flex flex-col gap-4 px-5 pt-5 pb-8">
      <div class="flex flex-col gap-6 rounded-xl border border-line bg-surface py-6">
        <div class="px-6 text-lg font-semibold leading-none">
          关键数据
        </div>
        <div class="px-6">
          <stat-strip :items="keyStats" />
        </div>
      </div>

      <div class="flex flex-col gap-6 rounded-xl border border-line bg-surface py-6">
        <div class="px-6 text-lg font-semibold leading-none">
          常用功能
        </div>
        <div class="flex flex-wrap gap-3 px-6">
          <n-button
            v-for="l in quickLinks"
            :key="l.path"
            @click="go(l.path)"
          >
            {{ l.label }}
          </n-button>
        </div>
      </div>

      <div class="flex flex-col gap-6 rounded-xl border border-line bg-surface py-6">
        <div class="px-6 text-lg font-semibold leading-none">
          待办提醒
        </div>
        <!-- 统计瓦片 = shadcn stat card：label text-sm muted + 数值 text-2xl bold，
             静止态仅边框，悬停微升 shadow-sm -->
        <div class="grid grid-cols-4 gap-4 px-6">
          <div
            v-for="t in todos"
            :key="t.label"
            class="flex cursor-pointer flex-col gap-2 rounded-xl border border-line bg-surface p-6 transition-shadow hover:shadow-sm"
            @click="go(t.path)"
          >
            <span class="text-sm text-weak">{{ t.label }}</span>
            <div
              class="text-2xl font-bold leading-tight tabular-nums"
              :class="t.count > 0 ? 'text-warning' : 'text-success'"
            >
              {{ t.count }}
            </div>
          </div>
        </div>
      </div>

      <div class="flex flex-col gap-6 rounded-xl border border-line bg-surface py-6">
        <div class="px-6 text-lg font-semibold leading-none">
          近 30 天销售趋势
        </div>
        <div class="px-6">
          <!-- 异步加载：加载期与失败态都占住 260px，避免下方「今日最新销售单」跳位 -->
          <trend-chart
            v-if="d"
            :points="d.trend30d"
          />
          <div
            v-else
            class="h-[260px]"
          />
        </div>
      </div>

      <div class="flex flex-col gap-6 rounded-xl border border-line bg-surface py-6">
        <div class="px-6 text-lg font-semibold leading-none">
          今日最新销售单
        </div>
        <!-- 迷你表（autoHeight 已随 AG Grid 退役）：定高容器内 ProTable 自持滚动 -->
        <div class="h-[240px] px-6">
          <pro-table
            row-key="id"
            caption="今日最新销售单"
            :columns="latestColumns"
            :data="d?.latestOrders ?? []"
            empty="今日暂无出库单"
          />
        </div>
      </div>
    </div>
  </n-scrollbar>
</template>
