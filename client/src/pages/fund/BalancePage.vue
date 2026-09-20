<script setup lang="ts">
import ListShell from '@/components/shells/ListShell.vue';
import {
  NButton,
  NDescriptions,
  NDescriptionsItem,
  NDrawer,
  NDrawerContent,
} from 'naive-ui';
import type { RowClickedEvent } from 'ag-grid-community';
import { useQuery } from '@tanstack/vue-query';
import type { FundBalanceDto, FundFlowItemDto } from '@butler/api-contracts';
import { fundApi } from '@/api/fund';
import { DataTable, cellRendererFn, type DataTableColumn } from '@/components/ui/data-table';
import { useDebounced } from '@/composables/use-debounced';
import { money } from '@/utils/format';
import { cmpMoney, isNegMoney } from '@/utils/money';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import SearchInput from '@/components/ui/SearchInput.vue';
defineOptions({ name: 'BalancePage' });

/**
 * 应收/应付账款共享页（3.5 / E1）：余额 = 期初 + 累计发生 − 退货 − 累计收付，实时推导。
 * 负余额 = 预付/多收（绿色）。行点击下钻往来流水（滚动余额）。
 */
const props = defineProps<{ kind: 'receivable' | 'payable' }>();

const title = computed(() => (props.kind === 'receivable' ? '应收账款' : '应付账款'));
const partyLabel = computed(() => (props.kind === 'receivable' ? '客户' : '供应商'));

const keyword = ref('');
const debounced = useDebounced(keyword);
const drillId = ref<number | null>(null);

const { data: listData, isFetching, refetch } = useQuery({
  queryKey: ['fund', computed(() => props.kind), 'list', debounced],
  queryFn: () =>
    props.kind === 'receivable'
      ? fundApi.receivableList({ keyword: debounced.value || undefined })
      : fundApi.payableList({ keyword: debounced.value || undefined }),
});

const { data: flowData } = useQuery({
  queryKey: ['fund', computed(() => props.kind), 'flow', drillId],
  queryFn: () =>
    props.kind === 'receivable'
      ? fundApi.receivableFlow({ customerId: drillId.value! })
      : fundApi.payableFlow({ supplierId: drillId.value! }),
  enabled: computed(() => drillId.value != null),
});

const columns: DataTableColumn<FundBalanceDto>[] = [
  { field: 'partyName', headerName: partyLabel.value, width: 180, tooltipField: 'partyName' },
  { field: 'openingBalance', headerName: '期初', width: 110, valueFormatter: (p) => money(p.value) },
  {
    field: 'accruedTotal',
    headerName: props.kind === 'receivable' ? '累计销售' : '累计入库',
    width: 120,
    valueFormatter: (p) => money(p.value),
  },
  { field: 'returnTotal', headerName: '退货冲减', width: 110, valueFormatter: (p) => money(p.value) },
  {
    field: 'paidTotal',
    headerName: props.kind === 'receivable' ? '累计收款' : '累计付款',
    width: 120,
    valueFormatter: (p) => money(p.value),
  },
  {
    field: 'balance',
    headerName: '余额',
    width: 130,
    // 全量数据（无服务端分页），客户端排序安全
    sortable: true,
    sort: 'desc',
    comparator: (a, b) => cmpMoney(a, b),
    cellRenderer: cellRendererFn<FundBalanceDto, string>((p) =>
      h('span', {
        style: {
          fontWeight: 600,
          color: isNegMoney(p.value) ? '#52c41a' : cmpMoney(p.value, '0') > 0 ? '#cf1322' : undefined,
        },
      }, money(p.value)),
    ),
  },
  {
    colId: 'actions',
    headerName: '操作',
    width: 90,
    pinned: 'right',
    cellRenderer: cellRendererFn<FundBalanceDto, unknown>((p) =>
      h(
        NButton,
        { text: true, type: 'primary', size: 'small', onClick: () => p.data && setDrillId(p.data.partyId) },
        () => '往来明细',
      ),
    ),
  },
];

const flowColumns: DataTableColumn<FundFlowItemDto>[] = [
  { field: 'date', headerName: '日期', width: 160 },
  { field: 'kind', headerName: '业务', width: 90 },
  { field: 'refNo', headerName: '单号', width: 150, valueFormatter: (p) => p.value ?? '—' },
  {
    field: 'increase',
    headerName: '增加',
    width: 100,
    valueFormatter: (p) => (cmpMoney(p.value, '0') !== 0 ? money(p.value) : '—'),
  },
  {
    field: 'decrease',
    headerName: '减少',
    width: 100,
    valueFormatter: (p) => (cmpMoney(p.value, '0') !== 0 ? money(p.value) : '—'),
  },
  {
    field: 'balance',
    headerName: '余额',
    width: 110,
    cellRenderer: cellRendererFn<FundFlowItemDto, string>((p) =>
      h('span', { style: { fontWeight: 600 } }, money(p.value)),
    ),
  },
];

function flowRowKey(r: FundFlowItemDto): string {
  return `${r.date}-${r.kind}-${r.refNo ?? ''}-${r.increase}-${r.decrease}`;
}

function setDrillId(id: number) {
  drillId.value = id;
}

function onRowClicked(e: RowClickedEvent<FundBalanceDto>) {
  if (e.data) setDrillId(e.data.partyId);
}

const gridOptions = {
  onRowClicked,
  getRowStyle: () => ({ cursor: 'pointer' }),
};

// Drawer 开关跟随 drillId（关闭 = 清下钻 id，查询随之停用）
const drillOpen = computed({
  get: () => drillId.value != null,
  set: (v: boolean) => {
    if (!v) drillId.value = null;
  },
});
</script>

<template>
  <list-shell>
    <h4 class="text-xl font-semibold leading-[1.35] text-black/88">
      {{ title }}
    </h4>
    <div style="margin-bottom: 12px; display: inline-flex; gap: 8px; align-items: center">
      <search-input
        :search-button="false"
        v-model:value="keyword"
        :placeholder="partyLabel + '名称'"
        style="width: 220px"
      />
      <n-button @click="refetch()">
        <template #icon>
          <ui-icon
            name="refresh"
            :size="14"
          />
        </template>
      </n-button>
    </div>
    <data-table
      row-key="partyId"
      :persistence-key="`fund.balance.${kind}`"
      :columns="columns"
      :row-data="listData?.list"
      :loading="isFetching"
      :grid-options="gridOptions"
    />

    <n-drawer
      v-model:show="drillOpen"
      :width="760"
    >
      <n-drawer-content
        :title="`${title} · 往来明细`"
        closable
      >
        <template v-if="flowData">
          <n-descriptions
            size="small"
            :column="1"
          >
            <n-descriptions-item label="期初余额">
              {{ money(flowData.openingBalance) }}
            </n-descriptions-item>
          </n-descriptions>
          <data-table
            :row-key="flowRowKey"
            size="small"
            :grid-options="{ domLayout: 'autoHeight' }"
            :columns="flowColumns"
            :row-data="flowData.flows"
          />
          <div style="margin-top: 12px; text-align: right">
            <strong style="font-size: 15px">期末余额：{{ money(flowData.closingBalance) }}</strong>
          </div>
        </template>
      </n-drawer-content>
    </n-drawer>
  </list-shell>
</template>
