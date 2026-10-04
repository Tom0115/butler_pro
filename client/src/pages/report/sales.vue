<script setup lang="ts">
defineOptions({ name: 'ReportSales' });
import ListShell from '@/components/shells/ListShell.vue';
import { NButton, NDatePicker, NRadioButton, NRadioGroup } from 'naive-ui';
import { useQuery } from '@tanstack/vue-query';
import dayjs from 'dayjs';
import type { SalesReportRow } from '@butler/api-contracts';
import { reportApi } from '@/api/report';
import { DataTable, cellRendererFn, type DataTableColumn } from '@/components/ui/data-table';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import { money } from '@/utils/format';

type GroupBy = 'day' | 'product' | 'customer';

const GROUP_LABELS: Record<GroupBy, string> = {
  day: '按日',
  product: '按商品',
  customer: '按客户',
};

/** 销售报表（3.6）：日/商品/客户维度。2026-10-04 精简：成本/毛利与支付方式维度随资金域/成本体系退役。 */
const range = ref<[string, string]>([
  dayjs().startOf('month').format('YYYY-MM-DD'),
  dayjs().format('YYYY-MM-DD'),
]);
const groupBy = ref<GroupBy>('day');

const { data, isFetching, refetch } = useQuery({
  queryKey: ['report', 'sales', groupBy, computed(() => range.value[0]), computed(() => range.value[1])],
  queryFn: () =>
    reportApi.salesReport({
      groupBy: groupBy.value,
      startDate: range.value[0],
      endDate: range.value[1],
    }),
});

const R = 'ag-right-aligned-cell';
const RH = 'ag-right-aligned-header';

const columns = computed<DataTableColumn<SalesReportRow>[]>(() => [
  {
    field: 'key',
    headerName: GROUP_LABELS[groupBy.value],
    flex: 1,
    minWidth: 140,
    tooltipField: 'key',
    valueFormatter: (p) => String(p.value ?? ''),
  },
  { field: 'orderCount', headerName: '销售单数', width: 110, cellClass: R, headerClass: RH },
  {
    field: 'salesAmount',
    headerName: '销售额',
    width: 130,
    cellClass: R,
    headerClass: RH,
    cellRenderer: cellRendererFn<SalesReportRow, string>((p) =>
      h('span', { style: { fontWeight: 600 } }, money(p.value)),
    ),
  },
  // 其中税额（2026-09-26 价税口径）：销售额为不含税净额，税额单列（代收代付非收入）
  {
    field: 'taxAmount',
    headerName: '其中税额',
    width: 120,
    cellClass: R,
    headerClass: RH,
    valueFormatter: (p) => money(p.value),
  },
]);

function onRangeChange(v: [string, string] | null) {
  if (v && v[0] && v[1]) range.value = [v[0], v[1]];
}

function onGroupChange(v: string) {
  groupBy.value = v as GroupBy;
}
</script>

<template>
  <list-shell>
    <h4 class="text-xl font-semibold leading-[1.35] text-black/88">
      销售报表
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
      <n-radio-group
        :value="groupBy"
        @update:value="onGroupChange"
      >
        <n-radio-button
          v-for="(label, value) in GROUP_LABELS"
          :key="value"
          :value="value"
          :label="label"
        />
      </n-radio-group>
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
      row-key="key"
      persistence-key="report.sales"
      :columns="columns"
      :row-data="data?.list"
      :loading="isFetching"
      :pagination="{ mode: 'local', pageSize: 20, showTotal: (t: number) => `共 ${t} 行` }"
    />
  </list-shell>
</template>
