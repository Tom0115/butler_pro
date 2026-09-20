<script setup lang="ts">
defineOptions({ name: 'ReportPurchase' });
import ListShell from '@/components/shells/ListShell.vue';
import { NButton, NDatePicker } from 'naive-ui';
import { useQuery } from '@tanstack/vue-query';
import dayjs from 'dayjs';
import type { PurchaseReportRow } from '@butler/api-contracts';
import { reportApi } from '@/api/report';
import { DataTable, cellRendererFn, type DataTableColumn } from '@/components/ui/data-table';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import { money } from '@/utils/format';

/** 采购报表（3.6，时间段 × 供应商）：单数/订购金额/入库金额 */
const range = ref<[string, string]>([
  dayjs().startOf('month').format('YYYY-MM-DD'),
  dayjs().format('YYYY-MM-DD'),
]);

const { data, isFetching, refetch } = useQuery({
  queryKey: ['report', 'purchase', computed(() => range.value[0]), computed(() => range.value[1])],
  queryFn: () => reportApi.purchaseReport({ startDate: range.value[0], endDate: range.value[1] }),
});

const R = 'ag-right-aligned-cell';
const RH = 'ag-right-aligned-header';

const columns: DataTableColumn<PurchaseReportRow>[] = [
  { field: 'supplierName', headerName: '供应商', flex: 1, minWidth: 160, tooltipField: 'supplierName' },
  { field: 'orderCount', headerName: '采购单数', width: 100, cellClass: R, headerClass: RH },
  {
    field: 'orderAmount',
    headerName: '订购金额',
    width: 130,
    cellClass: R,
    headerClass: RH,
    cellRenderer: cellRendererFn<PurchaseReportRow, string>((p) =>
      h('span', { style: { fontWeight: 600 } }, money(p.value)),
    ),
  },
  {
    field: 'receiptAmount',
    headerName: '已入库金额',
    width: 130,
    cellClass: R,
    headerClass: RH,
    valueFormatter: (p) => money(p.value),
  },
];

function onRangeChange(v: [string, string] | null) {
  if (v && v[0] && v[1]) range.value = [v[0], v[1]];
}
</script>

<template>
  <list-shell>
    <h4 class="text-xl font-semibold leading-[1.35] text-black/88">
      采购报表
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
    </div>
    <data-table
      row-key="supplierId"
      persistence-key="report.purchase"
      :columns="columns"
      :row-data="data?.list"
      :loading="isFetching"
      :pagination="{ mode: 'local', pageSize: 20 }"
    />
  </list-shell>
</template>
