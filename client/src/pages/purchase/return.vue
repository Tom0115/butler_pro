<script setup lang="ts">
defineOptions({ name: 'PurchaseReturn' });
import ListShell from '@/components/shells/ListShell.vue';
import { NButton, NPopconfirm, NTag } from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import type { PurchaseReturnDto } from '@butler/api-contracts';
import { purchaseReturnApi } from '@/api/purchase';
import { DataTable, cellRendererFn, type DataTableColumn } from '@/components/ui/data-table';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import SearchInput from '@/components/ui/SearchInput.vue';
import { useDebounced } from '@/composables/use-debounced';
import { usePagination } from '@/composables/use-pagination';
import { usePermission } from '@/composables/use-permission';
import { toastSuccess } from '@/api/toast';
import { money } from '@/utils/format';
import PurchaseReturnCreateModal from './ReturnCreateModal.vue';

/**
 * 采购退货（3.2 / A7）：列表 + 新建弹窗。
 * 确认即生效：库存减少（按当前均价扣成本，不重算均价）；应付冲减由流水推导体现。
 * 作废（管理员）：库存反向回滚。
 */
const queryClient = useQueryClient();
const { has } = usePermission();
const canManage = has('purchase.manage');
const canVoid = has('sale.void');

const keyword = ref('');
const debouncedKeyword = useDebounced(keyword);
const { page, pageSize, setPage, pagination } = usePagination();

const listQuery = useQuery({
  queryKey: ['purchase', 'return', 'list', { page, pageSize, keyword: debouncedKeyword }],
  queryFn: () =>
    purchaseReturnApi.purchaseReturnList({
      page: page.value,
      pageSize: pageSize.value,
      keyword: debouncedKeyword.value || undefined,
    }),
  placeholderData: (prev) => prev,
});
const { data: listData, isFetching, refetch } = listQuery;

// 新建弹窗
const open = ref(false);

const { mutate: cancelMutate } = useMutation({
  mutationFn: (id: number) => purchaseReturnApi.purchaseReturnCancel({ id }),
  onSuccess: () => {
    toastSuccess('已作废（库存已回滚）');
    void queryClient.invalidateQueries({ queryKey: ['purchase'] });
    void queryClient.invalidateQueries({ queryKey: ['product'] });
  },
});

const columns = computed<DataTableColumn<PurchaseReturnDto>[]>(() => [
  { field: 'returnNo', headerName: '退货单号', width: 160 },
  { field: 'supplierName', headerName: '供应商', width: 160, tooltipField: 'supplierName' },
  {
    field: 'purchaseOrderNo',
    headerName: '关联采购单',
    width: 150,
    valueFormatter: (p) => p.value ?? '—',
  },
  { field: 'totalAmount', headerName: '金额', width: 110, valueFormatter: (p) => money(p.value) },
  {
    field: 'status',
    headerName: '状态',
    width: 90,
    cellRenderer: cellRendererFn<PurchaseReturnDto, PurchaseReturnDto['status']>((p) =>
      p.value === 'completed'
        ? h(NTag, { type: 'error' }, () => '已退货')
        : h(NTag, {}, () => '已作废'),
    ),
  },
  {
    field: 'remark',
    headerName: '备注',
    flex: 1,
    minWidth: 120,
    tooltipField: 'remark',
    valueFormatter: (p) => p.value ?? '—',
  },
  { field: 'creatorName', headerName: '经办人', width: 90 },
  { field: 'createdAt', headerName: '时间', width: 160 },
  ...(canVoid
    ? [
        {
          colId: 'actions',
          headerName: '操作',
          width: 90,
          pinned: 'right' as const,
          cellRenderer: cellRendererFn<PurchaseReturnDto, unknown>((p) => {
            const record = p.data;
            if (!record) return h('span');
            return record.canCancel
              ? h(
                  NPopconfirm,
                  { onPositiveClick: () => cancelMutate(record.id) },
                  {
                    default: () => '作废将回滚库存，确认？',
                    trigger: () =>
                      h(NButton, { text: true, type: 'error', size: 'small' }, () => '作废'),
                  },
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
      采购退货
    </h4>
    <div style="margin-bottom: 16px; display: flex; gap: 8px">
      <search-input
        :search-button="false"
        v-model:value="keyword"
        placeholder="退货单号 / 供应商"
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
        v-if="canManage"
        type="primary"
        @click="open = true"
      >
        <template #icon>
          <ui-icon
            name="plus"
            :size="14"
          />
        </template>
        新增退货
      </n-button>
    </div>

    <data-table
      row-key="id"
      persistence-key="purchase.return"
      :columns="columns"
      :row-data="listData?.list"
      :loading="isFetching"
      :pagination="pagination(listData?.total ?? 0)"
    />

    <purchase-return-create-modal
      :open="open"
      @close="open = false"
    />
  </list-shell>
</template>
