<script setup lang="ts">
defineOptions({ name: 'ReportInventorySummary' });
import ListShell from '@/components/shells/ListShell.vue';
import { NButton, NDatePicker } from 'naive-ui';
import { useQuery } from '@tanstack/vue-query';
import dayjs from 'dayjs';
import type { InventorySummaryRow } from '@butler/api-contracts';
import { reportApi } from '@/api/report';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn } from '@/components/ui/pro-table';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';

/** 库存变动汇总（3.6，时间段 × 商品，纯数量口径）：期初/销售出库/退货净/调整盘盈亏/期末 */
const range = ref<[string, string]>([
  dayjs().startOf('month').format('YYYY-MM-DD'),
  dayjs().format('YYYY-MM-DD'),
]);

const { data, isFetching, refetch } = useQuery({
  queryKey: ['report', 'inventory-summary', computed(() => range.value[0]), computed(() => range.value[1])],
  queryFn: () =>
    reportApi.inventorySummary({ startDate: range.value[0], endDate: range.value[1] }),
});

const columns: ProColumn[] = [
  { key: 'productCode', title: '编码', width: 90 },
  { key: 'productName', title: '商品', minWidth: 140 },
  { key: 'unitName', title: '单位', width: 70, align: 'center', format: (row) => String(row.unitName ?? '') },
  { key: 'openingQty', title: '期初数量', width: 100, align: 'right' },
  { key: 'saleOut', title: '销售出库', width: 100, align: 'right' },
  { key: 'returnNet', title: '退货净额', width: 100, align: 'right' },
  { key: 'adjustNet', title: '调整盘盈亏', width: 110, align: 'right' },
  { key: 'closingQty', title: '期末数量', width: 100, align: 'right', slot: 'closingQty' },
];

function onRangeChange(v: [string, string] | null) {
  if (v && v[0] && v[1]) range.value = [v[0], v[1]];
}
</script>

<template>
  <list-shell>
    <h4 class="text-xl font-semibold leading-[1.35] text-black/88">
      库存变动汇总
    </h4>
    <div style="margin-bottom: 12px; display: flex; gap: 8px; flex-wrap: wrap; align-items: center">
      <n-date-picker
        :formatted-value="range"
        type="daterange"
        value-format="yyyy-MM-dd"
        formatted-value-format="yyyy-MM-dd"
        clearable
        @update:formatted-value="onRangeChange"
      />
      <n-button @click="() => refetch()">
        <template #icon>
          <ui-icon
            name="refresh"
            :size="14"
          />
        </template>
      </n-button>
      <span style="color: rgba(0, 0, 0, 0.45)">纯数量口径（金额随成本体系退役，2026-10-04）</span>
    </div>
    <pro-table
      row-key="productId"
      persistence-key="report.inventory-summary"
      caption="库存变动汇总"
      :columns="columns"
      :data="data?.list ?? []"
      :loading="isFetching"
      :pagination="{ mode: 'local', pageSize: 20 }"
    >
      <!-- 期末数量：结果列加粗（沿用旧渲染口径） -->
      <template #closingQty="{ row }">
        <span class="font-semibold">{{ (row as InventorySummaryRow).closingQty ?? '' }}</span>
      </template>
    </pro-table>
  </list-shell>
</template>
