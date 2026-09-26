<script setup lang="ts">
defineOptions({ name: 'SaleList' });
import ListShell from '@/components/shells/ListShell.vue';
import FilterBar from '@/components/ui/FilterBar.vue';
import { NButton, NCheckbox, NPopconfirm, NSelect, NTabPane, NTabs, NTag } from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import {
  PAYMENT_METHOD_NAMES,
  SALES_ORDER_STATUS_NAMES,
  SALES_PAYMENT_STATUS_NAMES,
  type PaymentMethod,
  type SalesItemSummaryDto,
  type SalesOrderDto,
  type SalesOrderStatus,
} from '@butler/api-contracts';
import { salesApi } from '@/api/sales';
import { DataTable, cellRendererFn, type DataTableColumn } from '@/components/ui/data-table';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import { useDebounced } from '@/composables/use-debounced';
import { usePagination } from '@/composables/use-pagination';
import { confirmWithReason } from '@/composables/confirm-with-reason';
import { usePermission } from '@/composables/use-permission';
import { toastSuccess } from '@/api/toast';
import { money } from '@/utils/format';
import { SALES_STATUS_COLOR, SALES_TAB_ITEMS } from './constants';
import SalesDetailDrawer from './SalesDetailDrawer.vue';
import InvoiceModal from './InvoiceModal.vue';

/** 销售单列表（3.3）：待出库可【执行出库】；作废仅管理员 */
const router = useRouter();
const route = useRoute();
const queryClient = useQueryClient();
const { has } = usePermission();
const canVoid = has('sale.void');

const status = ref<SalesOrderStatus | undefined>();
const keyword = ref('');
const hideCancelled = ref(true);
const detailId = ref<number | null>(null);
// 开票筛选（D11）：值域混排状态（未开票/待开票/已开票）与票种（普票/专票）——
// 状态管"跟进清单"，票种管"专票台账"，一个下拉两条路都通
const invoiceFilter = ref<string | null>(null);
const invoiceFilterOptions = [
  { label: '未开票', value: 'none' },
  { label: '待开票', value: 'pending' },
  { label: '已开票', value: 'invoiced' },
  { label: '普票', value: 'general' },
  { label: '专票', value: 'special' },
];
const debouncedKeyword = useDebounced(keyword);
const { page, pageSize, setPage, pagination } = usePagination();

// 底部视图切换：单据列表 ↔ 商品明细（按商品汇总）
const view = ref<'orders' | 'items'>('orders');

const listQuery = useQuery({
  queryKey: ['sale', 'list', { page, pageSize, status, keyword: debouncedKeyword, hideCancelled, invoiceFilter }],
  queryFn: () =>
    salesApi.salesList({
      page: page.value,
      pageSize: pageSize.value,
      status: status.value,
      keyword: debouncedKeyword.value || undefined,
      hideCancelled: hideCancelled.value,
      invoiceType: invoiceFilter.value === 'general' || invoiceFilter.value === 'special' ? invoiceFilter.value : undefined,
      invoiceStatus:
        invoiceFilter.value === 'none' || invoiceFilter.value === 'pending' || invoiceFilter.value === 'invoiced'
          ? (invoiceFilter.value as 'none' | 'pending' | 'invoiced')
          : undefined,
    }),
  placeholderData: (prev) => prev,
});
const { data: listData, isFetching, refetch } = listQuery;

// 商品明细视图（仅切换到该视图时查询）
const summaryQuery = useQuery({
  queryKey: ['sale', 'item-summary', { status, keyword: debouncedKeyword, hideCancelled }],
  queryFn: () =>
    salesApi.salesItemSummary({
      status: status.value,
      keyword: debouncedKeyword.value || undefined,
      hideCancelled: hideCancelled.value,
    }),
  enabled: computed(() => view.value === 'items'),
  placeholderData: (prev) => prev,
});
const { data: summaryData, isFetching: summaryFetching } = summaryQuery;
const summaryColumns: DataTableColumn<SalesItemSummaryDto>[] = [
  { field: 'code', headerName: '编码', width: 110 },
  { field: 'name', headerName: '商品', flex: 1, minWidth: 160, tooltipField: 'name' },
  { field: 'spec', headerName: '规格', width: 140, valueFormatter: (p) => p.value ?? '—' },
  { field: 'unitName', headerName: '单位', width: 70 },
  { field: 'qty', headerName: '销售数量', width: 110 },
  { field: 'amount', headerName: '金额', width: 120, valueFormatter: (p) => money(p.value) },
];

// 开单成功跳回列表时带 ?new=1：消费后强制刷新一次
onMounted(() => {
  if (route.query.new === '1') {
    void router.replace({ query: {} });
    void listQuery.refetch();
  }
});

const { mutate: executeMutate } = useMutation({
  mutationFn: (id: number) => salesApi.salesExecute({ id }),
  onSuccess: () => {
    toastSuccess('出库成功');
    void queryClient.invalidateQueries({ queryKey: ['sale'] });
    void queryClient.invalidateQueries({ queryKey: ['product'] });
  },
});

const { mutate: cancelMutate } = useMutation({
  mutationFn: (args: { id: number; cancelReason: string }) => salesApi.salesCancel(args),
  onSuccess: () => {
    toastSuccess('已作废（库存与账款已回滚）');
    void queryClient.invalidateQueries({ queryKey: ['sale'] });
    void queryClient.invalidateQueries({ queryKey: ['product'] });
  },
});

function onCancel(id: number) {
  confirmWithReason({
    title: '作废销售单',
    placeholder: '请填写作废原因（必填）',
    okText: '确认作废',
    emptyMessage: '请填写作废原因',
    onConfirm: (reason) =>
      new Promise<void>((resolve) => {
        cancelMutate({ id, cancelReason: reason }, { onSuccess: () => resolve() });
      }),
  });
}

function openDetail(id: number) {
  detailId.value = id;
}

// 开票补录弹窗（D11）：非作废单随时可补录（canEdit 与编辑同口径）
const invoiceModalId = ref<number | null>(null);
function openInvoice(id: number) {
  invoiceModalId.value = id;
}

const columns = computed<DataTableColumn<SalesOrderDto>[]>(() => [
  {
    field: 'orderNo',
    headerName: '单号',
    width: 160,
    cellRenderer: cellRendererFn<SalesOrderDto, string>((p) =>
      h(
        NButton,
        { text: true, type: 'primary', size: 'small', style: { paddingLeft: 0 }, onClick: () => p.data && openDetail(p.data.id) },
        () => p.value,
      ),
    ),
  },
  {
    field: 'customerName',
    headerName: '客户',
    width: 140,
    tooltipField: 'customerName',
    valueFormatter: (p) => p.value ?? '散客',
  },
  { field: 'totalAmount', headerName: '金额', width: 100, valueFormatter: (p) => money(p.value) },
  { field: 'paidAmount', headerName: '已收', width: 100, valueFormatter: (p) => money(p.value) },
  {
    field: 'paymentStatus',
    headerName: '收款',
    width: 90,
    cellRenderer: cellRendererFn<SalesOrderDto, SalesOrderDto['paymentStatus']>((p) =>
      h(
        NTag,
        { type: p.value === 'paid' ? 'success' : p.value === 'partial' ? 'warning' : 'error' },
        () => (p.value != null ? SALES_PAYMENT_STATUS_NAMES[p.value] : ''),
      ),
    ),
  },
  {
    field: 'paymentMethod',
    headerName: '方式',
    width: 80,
    valueFormatter: (p) =>
      p.value != null ? PAYMENT_METHOD_NAMES[p.value as PaymentMethod] : '',
  },
  // 开票（D11）：未开票降噪 —；待开票 橙标"待开"（清单发会计未回的跟进清单）；已开票绿标票种。
  // 悬停显示发票号（按号追溯也可直接在搜索框输入发票号）
  {
    field: 'invoiceStatus',
    headerName: '开票',
    width: 84,
    tooltipField: 'invoiceNo',
    cellRenderer: cellRendererFn<SalesOrderDto, SalesOrderDto['invoiceStatus']>((p) => {
      if (p.value == null) return h('span');
      if (p.value === 'none') return h('span', { style: { color: 'rgba(0,0,0,0.3)' } }, '—');
      if (p.value === 'pending') {
        return h(NTag, { type: 'warning', size: 'small', bordered: false }, () => '待开');
      }
      return h(
        NTag,
        { type: 'success', size: 'small', bordered: false },
        () => (p.data?.invoiceType === 'special' ? '专票' : '普票'),
      );
    }),
  },
  {
    field: 'status',
    headerName: '状态',
    width: 90,
    cellRenderer: cellRendererFn<SalesOrderDto, SalesOrderStatus>((p) => {
      if (p.value == null) return h('span');
      const v = p.value;
      return h(NTag, { type: SALES_STATUS_COLOR[v] }, () => SALES_ORDER_STATUS_NAMES[v]);
    }),
  },
  { field: 'saleDate', headerName: '销售日期', width: 110 },
  {
    field: 'remark',
    headerName: '备注',
    flex: 1,
    minWidth: 120,
    tooltipField: 'remark',
    valueFormatter: (p) => p.value ?? '—',
  },
  { field: 'creatorName', headerName: '开单人', width: 90 },
  {
    colId: 'actions',
    headerName: '操作',
    width: 205,
    pinned: 'right',
    cellRenderer: cellRendererFn<SalesOrderDto, unknown>((p) => {
      const row = p.data;
      if (!row) return h('span');
      const buttons = [] as ReturnType<typeof h>[];
      if (row.canExecute) {
        buttons.push(
          h(
            NPopconfirm,
            { onPositiveClick: () => executeMutate(row.id) },
            {
              default: () => '执行出库将扣减库存，确认？',
              trigger: () => h(NButton, { text: true, type: 'primary', size: 'small' }, () => '执行出库'),
            },
          ),
        );
      }
      if (row.canEdit) {
        buttons.push(
          h(NButton, { text: true, type: 'primary', size: 'small', onClick: () => router.push(`/sale/edit/${row.id}`) }, () => '编辑'),
        );
        buttons.push(
          h(NButton, { text: true, type: 'primary', size: 'small', onClick: () => openInvoice(row.id) }, () => '开票'),
        );
      }
      if (row.status === 'completed') {
        buttons.push(
          h(NButton, { text: true, type: 'primary', size: 'small', onClick: () => window.open(`/sale/print/${row.id}`, '_blank') }, () => '打印'),
        );
        buttons.push(
          h(NButton, { text: true, type: 'primary', size: 'small', onClick: () => router.push(`/sale/return?from=${row.id}`) }, () => '退换货'),
        );
      }
      if (row.canCancel && canVoid) {
        buttons.push(
          h(
            NPopconfirm,
            { onPositiveClick: () => onCancel(row.id) },
            {
              default: () => '作废后整单回滚，确认？',
              trigger: () => h(NButton, { text: true, type: 'error', size: 'small' }, () => '作废'),
            },
          ),
        );
      }
      buttons.push(
        h(NButton, { text: true, type: 'primary', size: 'small', onClick: () => openDetail(row.id) }, () => '详情'),
      );
      return h('span', { style: { display: 'inline-flex', gap: '4px' } }, buttons);
    }),
  },
]);

function onTabChange(k: string | number) {
  status.value = k === 'all' ? undefined : (k as SalesOrderStatus);
  setPage(1);
}
</script>

<template>
  <list-shell>
    <template #filter>
      <filter-bar
        v-model:value="keyword"
        placeholder="单号 / 客户 / 发票号"
        @update:value="() => setPage(1)"
      >
        <n-select
          :value="invoiceFilter"
          :options="invoiceFilterOptions"
          placeholder="开票"
          clearable
          size="small"
          class="w-[96px]"
          @update:value="(v: string | null) => { invoiceFilter = v; setPage(1); }"
        />
        <n-checkbox
          v-model:checked="hideCancelled"
          @update:checked="() => setPage(1)"
        >
          隐藏作废单据
        </n-checkbox>
      </filter-bar>
    </template>
    <template #toolbar>
      <n-tabs
        :value="status ?? 'all'"
        type="line"
        @update:value="onTabChange"
      >
        <n-tab-pane
          v-for="t in SALES_TAB_ITEMS"
          :key="t.key"
          :name="t.key"
          :tab="t.label"
        />
      </n-tabs>
      <n-button
        type="primary"
        @click="router.push('/sale/pos')"
      >
        去开单
      </n-button>
    </template>
    <template #toolbar-right>
      <n-button @click="() => refetch()">
        <template #icon>
          <ui-icon
            name="refresh"
            :size="14"
          />
        </template>
      </n-button>
    </template>

    <data-table
      v-if="view === 'orders'"
      row-key="id"
      persistence-key="sale.list"
      :columns="columns"
      :row-data="listData?.list"
      :loading="isFetching"
      :pagination="pagination(listData?.total ?? 0)"
    >
      <template #footer>
        <div class="flex items-center justify-between px-[16px] py-[6px]">
          <div class="flex items-center gap-[24px]">
            <span
              v-for="t in listData?.totals"
              :key="t.label"
              class="text-[13px]"
            >
              <span class="text-black/45">{{ t.label }}：</span>
              <span class="font-semibold">{{ t.value }}</span>
            </span>
          </div>
          <n-button
            text
            type="primary"
            size="small"
            @click="view = 'items'"
          >
            商品明细
          </n-button>
        </div>
      </template>
    </data-table>
    <data-table
      v-else
      row-key="productId"
      :columns="summaryColumns"
      :row-data="summaryData?.list"
      :loading="summaryFetching"
    >
      <template #footer>
        <div class="flex justify-center py-[6px]">
          <n-button
            text
            type="primary"
            size="small"
            @click="view = 'orders'"
          >
            单据列表
          </n-button>
        </div>
      </template>
    </data-table>

    <sales-detail-drawer
      :detail-id="detailId"
      @close="detailId = null"
    />

    <invoice-modal
      :open="invoiceModalId != null"
      :order-id="invoiceModalId"
      @close="invoiceModalId = null"
    />
  </list-shell>
</template>
