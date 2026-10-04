<script setup lang="ts">
defineOptions({ name: 'ReportInventorySummary' });
import ListShell from '@/components/shells/ListShell.vue';
import { NButton, NDatePicker } from 'naive-ui';
import { useQuery } from '@tanstack/vue-query';
import dayjs from 'dayjs';
import type { InventorySummaryRow } from '@butler/api-contracts';
import { reportApi } from '@/api/report';
import { DataTable, cellRendererFn, type DataTableColumn } from '@/components/ui/data-table';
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

const R = 'ag-right-aligned-cell';
const RH = 'ag-right-aligned-header';

const columns: DataTableColumn<InventorySummaryRow>[] = [
  { field: 'productCode', headerName: '编码', width: 90 },
  { field: 'productName', headerName: '商品', flex: 1, minWidth: 140, tooltipField: 'productName' },
  { field: 'unitName', headerName: '单位', width: 70, valueFormatter: (p) => p.value ?? '—' },
  { field: 'openingQty', headerName: '期初数量', width: 100, cellClass: R, headerClass: RH },
  { field: 'saleOut', headerName: '销售出库', width: 100, cellClass: R, headerClass: RH },
  { field: 'returnNet', headerName: '退货净额', width: 100, cellClass: R, headerClass: RH },
  { field: 'adjustNet', headerName: '调整盘盈亏', width: 110, cellClass: R, headerClass: RH },
  {
    field: 'closingQty',
    headerName: '期末数量',
    width: 100,
    cellClass: R,
    headerClass: RH,
    cellRenderer: cellRendererFn<InventorySummaryRow, string>((p) =>
      h('span', { style: { fontWeight: 600 } }, String(p.value ?? '')),
    ),
  },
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
    <data-table
      row-key="productId"
      persistence-key="report.inventory-summary"
      size="small"
      :columns="columns"
      :row-data="data?.list"
      :loading="isFetching"
      :pagination="{ mode: 'local', pageSize: 20 }"
    />
  </list-shell>
</template>
