<script setup lang="ts">
defineOptions({ name: 'SaleList' });
import CardShell from '@/components/list-page/card-shell.vue';
import { NButton, NPopconfirm, NTabPane, NTabs, NTag } from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import {
  PAYMENT_METHOD_NAMES,
  SALES_ORDER_STATUS_NAMES,
  SALES_PAYMENT_STATUS_NAMES,
  type PaymentMethod,
  type SalesOrderDto,
  type SalesOrderStatus,
} from '@butler/api-contracts';
import { salesApi } from '@/api/sales';
import { AgTable, cellRendererFn, type AgTableColumn } from '@/components/ag-table';
import AppIcon from '@/components/app-icon/app-icon.vue';
import SearchInput from '@/components/search-input/search-input.vue';
import { useDebounced } from '@/composables/use-debounced';
import { usePagination } from '@/composables/use-pagination';
import { confirmWithReason } from '@/composables/confirm-with-reason';
import { usePermission } from '@/composables/use-permission';
import { toastSuccess } from '@/api/toast';
import { money } from '@/utils/format';
import { SALES_STATUS_COLOR, SALES_TAB_ITEMS } from './constants';
import SalesDetailDrawer from './sales-detail-drawer.vue';

/** 销售单列表（3.3）：待出库可【执行出库】；作废仅管理员 */
const router = useRouter();
const route = useRoute();
const queryClient = useQueryClient();
const { has } = usePermission();
const canVoid = has('sale.void');

const status = ref<SalesOrderStatus | undefined>();
const keyword = ref('');
const detailId = ref<number | null>(null);
const debouncedKeyword = useDebounced(keyword);
const { page, pageSize, setPage, pagination } = usePagination();

const listQuery = useQuery({
  queryKey: ['sale', 'list', { page, pageSize, status, keyword: debouncedKeyword }],
  queryFn: () =>
    salesApi.salesList({
      page: page.value,
      pageSize: pageSize.value,
      status: status.value,
      keyword: debouncedKeyword.value || undefined,
    }),
  placeholderData: (prev) => prev,
});
const { data: listData, isFetching, refetch } = listQuery;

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

const columns = computed<AgTableColumn<SalesOrderDto>[]>(() => [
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
    width: 170,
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
  <CardShell>
    <h4 class="text-xl font-semibold leading-[1.35] text-black/88">
      销售单
    </h4>
    <div style="margin-bottom: 12px; display: flex; gap: 8px; flex-wrap: wrap; align-items: center">
      <SearchInput
        v-model:value="keyword"
        placeholder="单号 / 客户"
        style="width: 220px"
        @update:value="() => setPage(1)"
      />
      <NButton @click="() => refetch()">
        <template #icon>
          <AppIcon
            name="refresh"
            :size="14"
          />
        </template>
      </NButton>
      <NButton
        type="primary"
        @click="router.push('/sale/pos')"
      >
        去开单
      </NButton>
    </div>

    <NTabs
      :value="status ?? 'all'"
      type="line"
      @update:value="onTabChange"
    >
      <NTabPane
        v-for="t in SALES_TAB_ITEMS"
        :key="t.key"
        :name="t.key"
        :tab="t.label"
      />
    </NTabs>

    <AgTable
      row-key="id"
      persistence-key="sale.list"
      :columns="columns"
      :row-data="listData?.list"
      :loading="isFetching"
      :pagination="pagination(listData?.total ?? 0)"
    />

    <SalesDetailDrawer
      :detail-id="detailId"
      @close="detailId = null"
    />
  </CardShell>
</template>
