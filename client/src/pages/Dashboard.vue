<script setup lang="ts">
defineOptions({ name: 'Dashboard' });
import { NButton, NScrollbar } from 'naive-ui';
import { STOCK_WARNING } from '@butler/api-contracts';
import { useQuery } from '@tanstack/vue-query';
import { inventoryApi } from '@/api/inventory';

/** 首页：仅保留常用功能 + 待办提醒（2026-11-08 精简；指标卡 / 销售趋势图 / 今日最新销售单已随报表下线移除）。 */
const router = useRouter();

const { data: warningData } = useQuery({
  queryKey: ['inventory', 'stock-warning-count'],
  queryFn: () => inventoryApi.stockWarningCount({}),
  refetchInterval: 60_000,
});

// 常用功能快捷入口
const quickLinks = [
  { label: '销售开单', path: '/sale/pos' },
  { label: '商品列表', path: '/product/list' },
  { label: '库存查询', path: '/inventory/stock' },
  { label: '客户', path: '/customer' },
];

const todos = computed<Array<{ label: string; count: number; path: string }>>(() => [
  { label: '库存预警商品', count: warningData.value?.count ?? 0, path: `/inventory/stock?warning=${STOCK_WARNING.WARNED}` },
]);

function go(path?: string) {
  if (path) void router.push(path);
}
</script>

<template>
  <n-scrollbar
    class="h-full"
    :vertical-rail-style="{ right: '-8px' }"
  >
    <div class="flex flex-col gap-4 px-5 pt-5 pb-8">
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
    </div>
  </n-scrollbar>
</template>
