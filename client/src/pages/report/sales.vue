<script setup lang="ts">
defineOptions({ name: 'ReportSales' });
import ListShell from '@/components/shells/ListShell.vue';
import { NButton, NDatePicker, NRadioButton, NRadioGroup } from 'naive-ui';
import { useQuery } from '@tanstack/vue-query';
import dayjs from 'dayjs';
import type { SalesReportRow } from '@butler/api-contracts';
import { reportApi } from '@/api/report';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn } from '@/components/ui/pro-table';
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

const columns = computed<ProColumn[]>(() => [
  { key: 'key', title: GROUP_LABELS[groupBy.value], minWidth: 140, format: (row) => String(row.key ?? '') },
  { key: 'orderCount', title: '销售单数', width: 110, align: 'right' },
  { key: 'salesAmount', title: '销售额', width: 130, align: 'right', slot: 'salesAmount' },
  // 其中税额（2026-09-26 价税口径）：销售额为不含税净额，税额单列（代收代付非收入）
  { key: 'taxAmount', title: '其中税额', width: 120, align: 'right', format: (row) => money(row.taxAmount as string) },
]);

function onRangeChange(v: [string, string] | null) {
  if (v && v[0] && v[1]) range.value = [v[0], v[1]];
}

function onGroupChange(v: string) {
  groupBy.value = v as GroupBy;
}
</script>

<template>
  <list-shell
    title="销售报表"
    description="按日 / 商品 / 客户维度查看销售额与税额"
  >
    <template #filter>
      <div class="flex flex-wrap items-center gap-[8px]">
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
    </template>
    <pro-table
      row-key="key"
      persistence-key="report.sales"
      caption="销售报表"
      :columns="columns"
      :data="data?.list ?? []"
      :loading="isFetching"
      :pagination="{ mode: 'local', pageSize: 20 }"
    >
      <!-- 销售额：主指标列加粗（沿用旧渲染口径） -->
      <template #salesAmount="{ row }">
        <span class="font-semibold">{{ money((row as SalesReportRow).salesAmount) }}</span>
      </template>
    </pro-table>
  </list-shell>
</template>
