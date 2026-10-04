<script setup lang="ts">
defineOptions({ name: 'SaleReturn' });
import ListShell from '@/components/shells/ListShell.vue';
import { NButton, NTag } from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import type { SaleReturnDto } from '@butler/api-contracts';
import { saleReturnApi } from '@/api/sales';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn, ProRow } from '@/components/ui/pro-table';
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
const { page, pageSize, setPage } = usePagination();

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

// 差价 slot 取值（沿用旧口径：客户多付琥珀、少付绿、持平中性）
function diffViewOf(row: ProRow): { cls: string; text: string } {
  const v = (row as SaleReturnDto).diffAmount;
  const cmp = cmpMoney(v ?? '0', '0');
  if (cmp > 0) return { cls: 'text-warning', text: money(v) };
  if (cmp < 0) return { cls: 'text-success', text: money(v) };
  return { cls: '', text: money(v) };
}

// 打印退换货单（模板里 window 不在全局白名单，经脚本函数接线）
function openPrint(id: number) {
  window.open(`/sale/return/print/${id}`, '_blank');
}

// 作废确认（确认原因必填，走 confirmWithReason；模板里 Promise 不在全局白名单，收口脚本函数）
function confirmVoid(row: ProRow) {
  const record = row as SaleReturnDto;
  if (!record.canCancel) return;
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
  });
}

const columns = computed<ProColumn[]>(() => [
  { key: 'returnNo', title: '退货单号', width: 150 },
  { key: 'type', title: '类型', width: 70, align: 'center', slot: 'type' },
  { key: 'customerName', title: '客户', width: 130, format: (row) => String(row.customerName ?? '散客') },
  { key: 'salesOrderNo', title: '原销售单', width: 150, format: (row) => String(row.salesOrderNo ?? '') },
  { key: 'returnAmount', title: '退回金额', width: 100, align: 'right', format: (row) => money(row.returnAmount as string) },
  { key: 'exchangeAmount', title: '换出金额', width: 100, align: 'right', format: (row) => money(row.exchangeAmount as string) },
  { key: 'diffAmount', title: '差价', width: 110, align: 'right', slot: 'diffAmount' },
  { key: 'status', title: '状态', width: 80, align: 'center', slot: 'status' },
  { key: 'createdAt', title: '时间', width: 160 },
  { key: 'print', title: '操作', width: 80, align: 'center', fixed: 'right', slot: 'print' },
  ...(canVoid
    ? [
        {
          key: 'voidActions',
          title: '作废',
          width: 80,
          align: 'center' as const,
          fixed: 'right' as const,
          slot: 'voidActions',
        },
      ]
    : []),
]);
</script>

<template>
  <list-shell
    title="销售退换货"
    description="退货 / 换货处理，作废自动回滚库存"
  >
    <template #actions>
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
    </template>
    <template #filter>
      <div class="flex items-center gap-[8px]">
        <search-input
          v-model:value="keyword"
          :search-button="false"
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
      </div>
    </template>

    <pro-table
      v-model:page="page"
      v-model:page-size="pageSize"
      row-key="id"
      persistence-key="sale.return"
      caption="退换货列表"
      remote
      :columns="columns"
      :data="listData?.list ?? []"
      :loading="isFetching"
      :pagination="{ mode: 'remote', total: listData?.total ?? 0 }"
    >
      <template #type="{ row }">
        <n-tag
          size="small"
          :bordered="false"
          :type="row.type === 'exchange' ? 'info' : 'error'"
        >
          {{ row.type === 'exchange' ? '换货' : '退货' }}
        </n-tag>
      </template>
      <template #diffAmount="{ row }">
        <span :class="diffViewOf(row).cls">{{ diffViewOf(row).text }}</span>
      </template>
      <template #status="{ row }">
        <n-tag
          size="small"
          :bordered="false"
          :type="row.status === 'completed' ? 'success' : 'default'"
        >
          {{ row.status === 'completed' ? '已确认' : '已作废' }}
        </n-tag>
      </template>
      <template #print="{ row }">
        <n-button
          text
          type="primary"
          size="small"
          @click="openPrint(row.id)"
        >
          打印
        </n-button>
      </template>
      <template #voidActions="{ row }">
        <n-button
          v-if="row.canCancel"
          text
          type="error"
          size="small"
          @click="confirmVoid(row)"
        >
          作废
        </n-button>
        <span
          v-else
          style="color: rgba(0, 0, 0, 0.45)"
        >已作废</span>
      </template>
    </pro-table>

    <sale-return-create-modal
      :open="open"
      @close="open = false"
    />
  </list-shell>
</template>
