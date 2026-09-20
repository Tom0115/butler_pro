<script setup lang="ts">
defineOptions({ name: 'PurchaseList' });
import ListShell from '@/components/shells/ListShell.vue';
import FilterBar from '@/components/ui/FilterBar.vue';
import { NButton, NCheckbox, NPopconfirm, NTabPane, NTabs, NTag } from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import dayjs from 'dayjs';
import {
  PURCHASE_ORDER_STATUS_NAMES,
  PURCHASE_PAYMENT_STATUS_NAMES,
  type PurchaseItemSummaryDto,
  type PurchaseOrderDto,
  type PurchaseOrderStatus,
} from '@butler/api-contracts';
import { purchaseApi } from '@/api/purchase';
import { DataTable, cellRendererFn, type DataTableColumn } from '@/components/ui/data-table';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import { useDebounced } from '@/composables/use-debounced';
import { usePagination } from '@/composables/use-pagination';
import { useQuickCreateParam } from '@/composables/use-quick-create';
import { confirmWithReason } from '@/composables/confirm-with-reason';
import { usePermission } from '@/composables/use-permission';
import { toastSuccess } from '@/api/toast';
import { money } from '@/utils/format';
import { paymentTagType, PURCHASE_STATUS_COLOR, PURCHASE_TAB_ITEMS } from './constants';
import PurchaseDetailDrawer from './PurchaseDetailDrawer.vue';
import DirectInboundModal from './DirectInboundModal.vue';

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
const hideCancelled = ref(true);
const detailId = ref<number | null>(null);
const debouncedKeyword = useDebounced(keyword);
const { page, pageSize, setPage, pagination } = usePagination();

// 免单直入弹窗
const directOpen = ref(false);

// 底部视图切换：单据列表 ↔ 商品明细（按商品汇总）
const view = ref<'orders' | 'items'>('orders');

const listQuery = useQuery({
  queryKey: ['purchase', 'list', { page, pageSize, status, keyword: debouncedKeyword, hideCancelled }],
  queryFn: () =>
    purchaseApi.purchaseList({
      page: page.value,
      pageSize: pageSize.value,
      status: status.value,
      keyword: debouncedKeyword.value || undefined,
      hideCancelled: hideCancelled.value,
    }),
  placeholderData: (prev) => prev,
});
const { data: listData, isFetching, refetch } = listQuery;

// 商品明细视图（仅切换到该视图时查询）
const summaryQuery = useQuery({
  queryKey: ['purchase', 'item-summary', { status, keyword: debouncedKeyword, hideCancelled }],
  queryFn: () =>
    purchaseApi.purchaseItemSummary({
      status: status.value,
      keyword: debouncedKeyword.value || undefined,
      hideCancelled: hideCancelled.value,
    }),
  enabled: computed(() => view.value === 'items'),
  placeholderData: (prev) => prev,
});
const { data: summaryData, isFetching: summaryFetching } = summaryQuery;
const summaryColumns: DataTableColumn<PurchaseItemSummaryDto>[] = [
  { field: 'code', headerName: '编码', width: 110 },
  { field: 'name', headerName: '商品', flex: 1, minWidth: 160, tooltipField: 'name' },
  { field: 'spec', headerName: '规格', width: 140, valueFormatter: (p) => p.value ?? '—' },
  { field: 'unitName', headerName: '单位', width: 70 },
  { field: 'orderedQty', headerName: '订购数量', width: 110 },
  { field: 'receivedQty', headerName: '已收数量', width: 110 },
  { field: 'amount', headerName: '金额', width: 120, valueFormatter: (p) => money(p.value) },
];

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

const columns = computed<DataTableColumn<ListRow>[]>(() => [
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
  <list-shell>
    <template #filter>
      <filter-bar
        v-model:value="keyword"
        placeholder="单号 / 供应商"
        @update:value="() => setPage(1)"
      >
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
          v-for="t in PURCHASE_TAB_ITEMS"
          :key="t.key"
          :name="t.key"
          :tab="t.label"
        />
      </n-tabs>
      <template v-if="canManage">
        <n-button
          :disabled="!canDirectInbound"
          @click="directOpen = true"
        >
          <template #icon>
            <ui-icon
              name="zap"
              :size="14"
            />
          </template>
          免单直入
        </n-button>
        <n-button
          type="primary"
          @click="router.push('/purchase/create')"
        >
          <template #icon>
            <ui-icon
              name="plus"
              :size="14"
            />
          </template>
          新增采购单
        </n-button>
      </template>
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
      persistence-key="purchase.list"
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

    <direct-inbound-modal
      :open="directOpen"
      @close="directOpen = false"
    />
    <purchase-detail-drawer
      :detail-id="detailId"
      @close="detailId = null"
    />
  </list-shell>
</template>
