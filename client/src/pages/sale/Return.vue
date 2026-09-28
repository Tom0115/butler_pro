<script setup lang="ts">
defineOptions({ name: 'SaleReturn' });
import ListShell from '@/components/shells/ListShell.vue';
import { NButton, NTag } from 'naive-ui';
import type { ValueFormatterParams } from 'ag-grid-community';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { PAYMENT_METHOD_NAMES, type SaleReturnDto } from '@butler/api-contracts';
import { saleReturnApi } from '@/api/sales';
import { DataTable, cellRendererFn, type DataTableColumn } from '@/components/ui/data-table';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import SearchInput from '@/components/ui/SearchInput.vue';
import { useDebounced } from '@/composables/use-debounced';
import { usePagination } from '@/composables/use-pagination';
import { confirmWithReason } from '@/composables/confirm-with-reason';
import { usePermission } from '@/composables/use-permission';
import { toastSuccess } from '@/api/toast';
import { money } from '@/utils/format';
import { cmpMoney } from '@/utils/money';
import SaleReturnCreateModal from './ReturnCreateModal.vue';

/**
 * 销售退换货（3.3 / D6）：列表 + 新建弹窗（见 ReturnCreateModal.vue）。
 * 作废（管理员）：库存回滚。
 */
const queryClient = useQueryClient();
const { has } = usePermission();
const canVoid = has('sale.void');
const canPos = has('sale.pos');

const keyword = ref('');
const debouncedKeyword = useDebounced(keyword);
const { page, pageSize, setPage, pagination } = usePagination();

const listQuery = useQuery({
  queryKey: ['sale', 'return', 'list', { page, pageSize, keyword: debouncedKeyword }],
  queryFn: () =>
    saleReturnApi.saleReturnList({
      page: page.value,
      pageSize: pageSize.value,
      keyword: debouncedKeyword.value || undefined,
    }),
  placeholderData: (prev) => prev,
});
const { data: listData, isFetching, refetch } = listQuery;

const open = ref(false);

const { mutate: cancelMutate } = useMutation({
  mutationFn: (id: number) => saleReturnApi.saleReturnCancel({ id, cancelReason: '作废退货' }),
  onSuccess: () => {
    toastSuccess('已作废（库存已回滚）');
    void queryClient.invalidateQueries({ queryKey: ['sale'] });
    void queryClient.invalidateQueries({ queryKey: ['product'] });
  },
});

const columns = computed<DataTableColumn<SaleReturnDto>[]>(() => [
  { field: 'returnNo', headerName: '退货单号', width: 150 },
  {
    field: 'type',
    headerName: '类型',
    width: 70,
    cellRenderer: cellRendererFn<SaleReturnDto, SaleReturnDto['type']>((p) =>
      p.value === 'exchange'
        ? h(NTag, { type: 'info' }, () => '换货')
        : h(NTag, { type: 'error' }, () => '退货'),
    ),
  },
  {
    field: 'customerName',
    headerName: '客户',
    width: 130,
    tooltipField: 'customerName',
    valueFormatter: (p) => p.value ?? '散客',
  },
  { field: 'salesOrderNo', headerName: '原销售单', width: 150, valueFormatter: (p) => p.value ?? '—' },
  { field: 'returnAmount', headerName: '退回金额', width: 100, valueFormatter: (p) => money(p.value) },
  { field: 'exchangeAmount', headerName: '换出金额', width: 100, valueFormatter: (p) => money(p.value) },
  {
    field: 'diffAmount',
    headerName: '差价',
    width: 90,
    cellRenderer: cellRendererFn<SaleReturnDto, string>((p) =>
      h(
        'span',
        {
          style: {
            color:
              cmpMoney(p.value ?? '0', '0') > 0
                ? '#faad14'
                : cmpMoney(p.value ?? '0', '0') < 0
                  ? '#52c41a'
                  : undefined,
          },
        },
        money(p.value),
      ),
    ),
  },
  {
    field: 'refundMethod',
    headerName: '结算',
    width: 130,
    valueFormatter: (p: ValueFormatterParams<SaleReturnDto, SaleReturnDto['refundMethod']>) =>
      p.data
        ? `${PAYMENT_METHOD_NAMES[p.data.refundMethod]}（${
            cmpMoney(p.data.diffAmount, '0') > 0
              ? '补收'
              : cmpMoney(p.data.diffAmount, '0') < 0
                ? p.data.refundMethod === 'credit'
                  ? '冲减应收'
                  : '退款'
                : '—'
          }）`
        : '',
  },
  {
    field: 'status',
    headerName: '状态',
    width: 80,
    cellRenderer: cellRendererFn<SaleReturnDto, SaleReturnDto['status']>((p) =>
      p.value === 'completed'
        ? h(NTag, { type: 'success' }, () => '已确认')
        : h(NTag, {}, () => '已作废'),
    ),
  },
  { field: 'createdAt', headerName: '时间', width: 160 },
  {
    colId: 'print',
    headerName: '操作',
    width: 80,
    pinned: 'right',
    cellRenderer: cellRendererFn<SaleReturnDto, unknown>((p) =>
      h(
        NButton,
        {
          text: true,
          type: 'primary',
          size: 'small',
          onClick: () => p.data && window.open(`/sale/return/print/${p.data.id}`, '_blank'),
        },
        () => '打印',
      ),
    ),
  },
  ...(canVoid
    ? [
        {
          colId: 'voidActions',
          headerName: '作废',
          width: 80,
          pinned: 'right' as const,
          cellRenderer: cellRendererFn<SaleReturnDto, unknown>((p) => {
            const record = p.data;
            if (!record) return h('span');
            return record.canCancel
              ? h(
                  NButton,
                  {
                    text: true,
                    type: 'error',
                    size: 'small',
                    onClick: () =>
                      confirmWithReason({
                        title: '作废退换货单',
                        placeholder: '作废原因（必填）',
                        okText: '确认作废',
                        emptyMessage: '请填写作废原因',
                        rows: 2,
                        onConfirm: () =>
                          new Promise<void>((resolve) => {
                            cancelMutate(record.id, { onSuccess: () => resolve() });
                          }),
                      }),
                  },
                  () => '作废',
                )
              : h('span', { style: { color: 'rgba(0, 0, 0, 0.45)' } }, '已作废');
          }),
        },
      ]
    : []),
]);
</script>

<template>
  <list-shell>
    <h4 class="text-xl font-semibold leading-[1.35] text-black/88">
      销售退换货
    </h4>
    <div style="margin-bottom: 16px; display: flex; gap: 8px">
      <search-input
        :search-button="false"
        v-model:value="keyword"
        placeholder="退货单号 / 客户"
        style="width: 220px"
        @update:value="() => setPage(1)"
      />
      <n-button @click="() => refetch()">
        <template #icon>
          <ui-icon
            name="refresh"
            :size="14"
          />
        </template>
      </n-button>
      <n-button
        v-if="canPos"
        type="primary"
        @click="open = true"
      >
        <template #icon>
          <ui-icon
            name="plus"
            :size="14"
          />
        </template>
        新增退换货
      </n-button>
    </div>

    <data-table
      row-key="id"
      persistence-key="sale.return"
      :columns="columns"
      :row-data="listData?.list"
      :loading="isFetching"
      :pagination="pagination(listData?.total ?? 0)"
    />

    <sale-return-create-modal
      :open="open"
      @close="open = false"
    />
  </list-shell>
</template>
