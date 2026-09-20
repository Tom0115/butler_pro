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
import { money } from '@/utils/format';

/** 进销存汇总（3.6，时间段 × 商品）：期初/采购入库/销售出库/退货/调整盘盈亏/期末 */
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
  { field: 'productCode', headerName: '编码', width: 80 },
  { field: 'productName', headerName: '商品', flex: 1, minWidth: 140, tooltipField: 'productName' },
  { field: 'unitName', headerName: '单位', width: 60, valueFormatter: (p) => p.value ?? '—' },
  { field: 'openingQty', headerName: '期初数量', width: 90, cellClass: R, headerClass: RH },
  { field: 'openingAmount', headerName: '期初金额', width: 110, cellClass: R, headerClass: RH, valueFormatter: (p) => money(p.value) },
  { field: 'purchaseIn', headerName: '采购入库', width: 90, cellClass: R, headerClass: RH },
  { field: 'saleOut', headerName: '销售出库', width: 90, cellClass: R, headerClass: RH },
  { field: 'returnNet', headerName: '退货净额', width: 90, cellClass: R, headerClass: RH },
  { field: 'adjustNet', headerName: '调整盘盈亏', width: 100, cellClass: R, headerClass: RH },
  {
    field: 'closingQty',
    headerName: '期末数量',
    width: 90,
    cellClass: R,
    headerClass: RH,
    cellRenderer: cellRendererFn<InventorySummaryRow, string>((p) =>
      h('span', { style: { fontWeight: 600 } }, String(p.value ?? '')),
    ),
  },
  {
    field: 'closingAmount',
    headerName: '期末金额',
    width: 110,
    cellClass: R,
    headerClass: RH,
    cellRenderer: cellRendererFn<InventorySummaryRow, string>((p) =>
      h('span', { style: { fontWeight: 600 } }, money(p.value)),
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
      进销存汇总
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
      <span style="color: rgba(0, 0, 0, 0.45)">库存金额按商品当前移动加权均价估值（A2）</span>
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
