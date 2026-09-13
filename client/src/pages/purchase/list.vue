<script setup lang="ts">
defineOptions({ name: 'PurchaseList' });
import CardShell from '@/components/list-page/card-shell.vue';
import { NButton, NPopconfirm, NTabPane, NTabs, NTag } from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import dayjs from 'dayjs';
import {
  PURCHASE_ORDER_STATUS_NAMES,
  PURCHASE_PAYMENT_STATUS_NAMES,
  type PurchaseOrderDto,
  type PurchaseOrderStatus,
} from '@butler/api-contracts';
import { purchaseApi } from '@/api/purchase';
import { AgTable, cellRendererFn, type AgTableColumn } from '@/components/ag-table';
import AppIcon from '@/components/app-icon/app-icon.vue';
import SearchInput from '@/components/search-input/search-input.vue';
import { useDebounced } from '@/composables/use-debounced';
import { usePagination } from '@/composables/use-pagination';
import { useQuickCreateParam } from '@/composables/use-quick-create';
import { confirmWithReason } from '@/composables/confirm-with-reason';
import { usePermission } from '@/composables/use-permission';
import { toastSuccess } from '@/api/toast';
import { money } from '@/utils/format';
import { paymentTagType, PURCHASE_STATUS_COLOR, PURCHASE_TAB_ITEMS } from './constants';
import PurchaseDetailDrawer from './purchase-detail-drawer.vue';
import DirectInboundModal from './direct-inbound-modal.vue';

/** 列表行 = 完整 DTO 去掉 receipts（仅详情返回） */
type ListRow = Omit<PurchaseOrderDto, 'receipts'>;

/** 采购单列表（3.2：在途/部分/已入库页签 + 货到了 + 超期标黄） */
const router = useRouter();
const queryClient = useQueryClient();
const { has } = usePermission();
const canManage = has('purchase.manage');
const canVoid = has('sale.void');
const canDirectInbound = has('purchase.manage') && has('inventory.adjust'); // 免单直入 = 仅管理员

const status = ref<PurchaseOrderStatus | undefined>();
const keyword = ref('');
const detailId = ref<number | null>(null);
const debouncedKeyword = useDebounced(keyword);
const { page, pageSize, setPage, pagination } = usePagination();

// 免单直入弹窗
const directOpen = ref(false);

const listQuery = useQuery({
  queryKey: ['purchase', 'list', { page, pageSize, status, keyword: debouncedKeyword }],
  queryFn: () =>
    purchaseApi.purchaseList({
      page: page.value,
      pageSize: pageSize.value,
      status: status.value,
      keyword: debouncedKeyword.value || undefined,
    }),
  placeholderData: (prev) => prev,
});
const { data: listData, isFetching, refetch } = listQuery;

// 菜单"新增采购单"快捷入口
useQuickCreateParam(() => router.push('/purchase/create'));

const { mutate: cancelMutate } = useMutation({
  mutationFn: (args: { id: number; cancelReason: string }) => purchaseApi.purchaseCancel(args),
  onSuccess: () => {
    toastSuccess('已取消');
    void queryClient.invalidateQueries({ queryKey: ['purchase'] });
  },
});

function onCancel(id: number) {
  confirmWithReason({
    title: '取消采购单',
    placeholder: '请填写取消原因（必填）',
    okText: '确认取消',
    emptyMessage: '请填写取消原因',
    onConfirm: (reason) =>
      new Promise<void>((resolve) => {
        cancelMutate({ id, cancelReason: reason }, { onSuccess: () => resolve() });
      }),
  });
}

const columns = computed<AgTableColumn<ListRow>[]>(() => [
  {
    field: 'orderNo',
    headerName: '单号',
    width: 170,
    cellRenderer: cellRendererFn<ListRow, string>((p) =>
      h(
        NButton,
        {
          text: true,
          type: 'primary',
          size: 'small',
          style: { paddingLeft: 0 },
          onClick: () => p.data && (detailId.value = p.data.id),
        },
        () => p.value,
      ),
    ),
  },
  { field: 'supplierName', headerName: '供应商', width: 160, tooltipField: 'supplierName' },
  { field: 'totalAmount', headerName: '金额', width: 110, valueFormatter: (p) => money(p.value) },
  { field: 'freight', headerName: '运费', width: 90, valueFormatter: (p) => money(p.value) },
  {
    field: 'status',
    headerName: '状态',
    width: 100,
    cellRenderer: cellRendererFn<ListRow, PurchaseOrderStatus>((p) => {
      const v = p.value;
      if (v == null) return h('span');
      return h(NTag, { type: PURCHASE_STATUS_COLOR[v] }, () => PURCHASE_ORDER_STATUS_NAMES[v]);
    }),
  },
  {
    field: 'paymentStatus',
    headerName: '付款状态',
    width: 130,
    cellRenderer: cellRendererFn<ListRow, string>((p) => {
      if (!p.data || p.value == null) return h('span');
      const v: string = p.value;
      const paid = p.data.paidAmount;
      return h(
        NTag,
        { type: paymentTagType(v) },
        () =>
          `${(PURCHASE_PAYMENT_STATUS_NAMES as Record<string, string>)[v] ?? v}${
            paid ? ` ${money(paid)}` : ''
          }`,
      );
    }),
  },
  { field: 'orderDate', headerName: '单据日期', width: 110 },
  {
    field: 'expectedArrivalDate',
    headerName: '预计到货',
    width: 130,
    cellRenderer: cellRendererFn<ListRow, string | null>((p) => {
      const row = p.data;
      if (!row) return null;
      const v = p.value;
      const active = row.status === 'in_transit' || row.status === 'partial';
      const today = dayjs().format('YYYY-MM-DD');
      const sevenDaysAgo = dayjs().subtract(7, 'day').format('YYYY-MM-DD');
      // 在途提醒（3.2）：填了预计到货日期已过 → 超期；未填 → 下单超 7 天默认提醒
      const overdue =
        active && ((v != null && v < today) || (v == null && row.orderDate < sevenDaysAgo));
      return h(
        'span',
        { style: overdue ? { color: '#d48806', fontWeight: 600 } : undefined },
        `${v ?? '—'}${overdue ? (v != null ? '（已超期）' : '（超7天未到）') : ''}`,
      );
    }),
  },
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
    width: 230,
    pinned: 'right',
    cellRenderer: cellRendererFn<ListRow, unknown>((p) => {
      const row = p.data;
      if (!row) return h('span');
      const buttons: ReturnType<typeof h>[] = [];
      if (row.canConfirm && canManage) {
        buttons.push(
          h(NButton, { text: true, type: 'primary', size: 'small', onClick: () => router.push(`/purchase/${row.id}/confirm`) }, () => '货到了'),
        );
      }
      if (row.canEdit && canManage) {
        buttons.push(
          h(NButton, { text: true, type: 'primary', size: 'small', onClick: () => router.push(`/purchase/edit/${row.id}`) }, () => '编辑'),
        );
      }
      if (row.canCancel && canVoid) {
        buttons.push(
          h(
            NPopconfirm,
            { onPositiveClick: () => onCancel(row.id) },
            {
              default: () => '取消后将进入已取消页签，确认？',
              trigger: () => h(NButton, { text: true, type: 'error', size: 'small' }, () => '取消'),
            },
          ),
        );
      }
      buttons.push(
        h(NButton, { text: true, type: 'primary', size: 'small', onClick: () => router.push(`/purchase/print/${row.id}`) }, () => '打印'),
      );
      buttons.push(
        h(NButton, { text: true, type: 'primary', size: 'small', onClick: () => (detailId.value = row.id) }, () => '详情'),
      );
      return h('span', { style: { display: 'inline-flex', gap: '4px' } }, buttons);
    }),
  },
]);

function onTabChange(k: string | number) {
  status.value = k === 'all' ? undefined : (k as PurchaseOrderStatus);
  setPage(1);
}
</script>

<template>
  <CardShell>
    <h4 class="text-xl font-semibold leading-[1.35] text-black/88">
      采购单
    </h4>
    <div style="margin-bottom: 12px; display: flex; gap: 8px; flex-wrap: wrap; align-items: center">
      <SearchInput
        v-model:value="keyword"
        placeholder="单号 / 供应商"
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
      <template v-if="canManage">
        <NButton
          :disabled="!canDirectInbound"
          @click="directOpen = true"
        >
          <template #icon>
            <AppIcon
              name="zap"
              :size="14"
            />
          </template>
          免单直入
        </NButton>
        <NButton
          type="primary"
          @click="router.push('/purchase/create')"
        >
          <template #icon>
            <AppIcon
              name="plus"
              :size="14"
            />
          </template>
          新增采购单
        </NButton>
      </template>
    </div>

    <NTabs
      :value="status ?? 'all'"
      type="line"
      @update:value="onTabChange"
    >
      <NTabPane
        v-for="t in PURCHASE_TAB_ITEMS"
        :key="t.key"
        :name="t.key"
        :tab="t.label"
      />
    </NTabs>

    <AgTable
      row-key="id"
      persistence-key="purchase.list"
      :columns="columns"
      :row-data="listData?.list"
      :loading="isFetching"
      :pagination="pagination(listData?.total ?? 0)"
    />

    <DirectInboundModal
      :open="directOpen"
      @close="directOpen = false"
    />
    <PurchaseDetailDrawer
      :detail-id="detailId"
      @close="detailId = null"
    />
  </CardShell>
</template>
