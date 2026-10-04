<script setup lang="ts">
defineOptions({ name: 'SaleList' });
import ListShell from '@/components/shells/ListShell.vue';
import FilterBar from '@/components/ui/FilterBar.vue';
import { NButton, NCheckbox, NPopconfirm, NSelect, NTabPane, NTabs, NTag } from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import {
  SALES_ORDER_STATUS_NAMES,
  type SalesOrderDto,
  type SalesOrderStatus,
} from '@butler/api-contracts';
import { salesApi } from '@/api/sales';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn, ProRow } from '@/components/ui/pro-table';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import { useDebounced } from '@/composables/use-debounced';
import { usePagination } from '@/composables/use-pagination';
import { confirmWithReason } from '@/composables/confirm-with-reason';
import { usePermission } from '@/composables/use-permission';
import { toastSuccess, toastWarning } from '@/api/toast';
import { clodopAvailable, printDeliveryViaClodop } from '@/utils/print/print';
import { money } from '@/utils/format';
import { SALES_STATUS_COLOR, SALES_TAB_ITEMS } from './constants';
import InvoiceModal from './InvoiceModal.vue';

/** 销售单列表（3.3）：作废仅管理员 */
const router = useRouter();
const route = useRoute();
const queryClient = useQueryClient();
const { has } = usePermission();
const canVoid = has('sale.void');

const status = ref<SalesOrderStatus | undefined>();
const keyword = ref('');
const hideCancelled = ref(true);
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
const { page, pageSize, setPage } = usePagination();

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
const summaryColumns: ProColumn[] = [
  { key: 'code', title: '编码', width: 110 },
  { key: 'name', title: '商品', minWidth: 160 },
  { key: 'spec', title: '规格', width: 140, format: (row) => String(row.spec ?? '') },
  { key: 'unitName', title: '单位', width: 70, align: 'center' },
  { key: 'qty', title: '销售数量', width: 110, align: 'right' },
  { key: 'amount', title: '金额', width: 120, align: 'right', format: (row) => money(row.amount as string) },
];

// 开单成功跳回列表时带 ?new=1：消费后强制刷新一次
onMounted(() => {
  if (route.query.new === '1') {
    void router.replace({ query: {} });
    void listQuery.refetch();
  }
});

const { mutate: cancelMutate } = useMutation({
  mutationFn: (args: { id: number; cancelReason: string }) => salesApi.salesCancel(args),
  onSuccess: () => {
    toastSuccess('已作废（库存已回滚）');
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

// 详情改整页（2026-09-28，原抽屉退役）：单号链接/详情按钮跳 /sale/detail/:id
function openDetail(id: number) {
  router.push(`/sale/detail/${id}`);
}

// 打印送货单：C-Lodop 在场静默送打（失败提示并降级），不在直接开打印页（降级渲染器）
async function onPrint(id: number) {
  if (clodopAvailable()) {
    const r = await printDeliveryViaClodop(id);
    if (r === 'printed') {
      toastSuccess('已发送打印');
      return;
    }
    toastWarning('C-Lodop 打印失败，已打开打印页');
  }
  window.open(`/sale/print/${id}`, '_blank');
}

// 开票补录弹窗（D11）：非作废单随时可补录（canEdit 与编辑同口径）
const invoiceModalId = ref<number | null>(null);
function openInvoice(id: number) {
  invoiceModalId.value = id;
}

// 开票 slot 取值：none 降噪 —；pending 橙标"待开"（清单发会计未回的跟进清单）；已开票绿标票种
function invoiceViewOf(row: ProRow): { kind: 'none' | 'pending' | 'invoiced'; invoiceType?: string; title?: string } {
  const r = row as SalesOrderDto;
  if (r.invoiceStatus == null) return { kind: 'none' };
  if (r.invoiceStatus === 'none') return { kind: 'none' };
  if (r.invoiceStatus === 'pending') return { kind: 'pending', title: r.invoiceNo ?? undefined };
  return { kind: 'invoiced', invoiceType: r.invoiceType === 'special' ? '专票' : '普票', title: r.invoiceNo ?? undefined };
}

function statusViewOf(row: ProRow): { type: 'default' | 'error' | 'success' | 'warning' | 'info'; text: string } {
  const v = (row as SalesOrderDto).status;
  return { type: SALES_STATUS_COLOR[v!], text: SALES_ORDER_STATUS_NAMES[v!] };
}

const columns = computed<ProColumn[]>(() => [
  { key: 'orderNo', title: '单号', width: 160, slot: 'orderNo' },
  { key: 'customerName', title: '客户', width: 140, format: (row) => String(row.customerName ?? '散客') },
  { key: 'totalAmount', title: '金额', width: 100, align: 'right', format: (row) => money(row.totalAmount as string) },
  { key: 'invoiceStatus', title: '开票', width: 84, align: 'center', slot: 'invoiceStatus' },
  { key: 'status', title: '状态', width: 90, align: 'center', slot: 'status' },
  { key: 'saleDate', title: '销售日期', width: 110 },
  { key: 'remark', title: '备注', minWidth: 120, format: (row) => String(row.remark ?? '') },
  { key: 'creatorName', title: '开单人', width: 90 },
  { key: 'actions', title: '操作', width: 205, align: 'center', fixed: 'right', slot: 'actions' },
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

    <!-- 表格 + 表底合计条（原 DataTable #footer 槽改表外条：合计与视图切换恒在视口底） -->
    <div
      v-if="view === 'orders'"
      class="flex min-h-0 flex-1 flex-col"
    >
      <pro-table
        v-model:page="page"
        v-model:page-size="pageSize"
        class="min-h-0 flex-1"
        row-key="id"
        persistence-key="sale.list"
        caption="销售单列表"
        remote
        :columns="columns"
        :data="listData?.list ?? []"
        :loading="isFetching"
        :pagination="{ mode: 'remote', total: listData?.total ?? 0 }"
      >
        <template #orderNo="{ row }">
          <n-button
            text
            type="primary"
            size="small"
            style="padding-left: 0"
            @click="openDetail(row.id)"
          >
            {{ row.orderNo }}
          </n-button>
        </template>
        <template #invoiceStatus="{ row }">
          <span
            v-if="invoiceViewOf(row).kind === 'none'"
            style="color: var(--bp-text-faint)"
          >—</span>
          <n-tag
            v-else-if="invoiceViewOf(row).kind === 'pending'"
            type="warning"
            size="small"
            :bordered="false"
            :title="invoiceViewOf(row).title"
          >
            待开
          </n-tag>
          <n-tag
            v-else
            type="success"
            size="small"
            :bordered="false"
            :title="invoiceViewOf(row).title"
          >
            {{ invoiceViewOf(row).invoiceType }}
          </n-tag>
        </template>
        <template #status="{ row }">
          <n-tag
            size="small"
            :bordered="false"
            :type="statusViewOf(row).type"
          >
            {{ statusViewOf(row).text }}
          </n-tag>
        </template>
        <template #actions="{ row }">
          <span class="inline-flex gap-[8px]">
            <n-button
              v-if="row.canEdit"
              text
              type="primary"
              size="small"
              @click="router.push(`/sale/edit/${row.id}`)"
            >
              编辑
            </n-button>
            <n-button
              v-if="row.canEdit"
              text
              type="primary"
              size="small"
              @click="openInvoice(row.id)"
            >
              开票
            </n-button>
            <n-button
              v-if="row.status === 'completed'"
              text
              type="primary"
              size="small"
              @click="onPrint(row.id)"
            >
              打印
            </n-button>
            <n-button
              v-if="row.status === 'completed'"
              text
              type="primary"
              size="small"
              @click="router.push(`/sale/return?from=${row.id}`)"
            >
              退换货
            </n-button>
            <n-popconfirm
              v-if="row.canCancel && canVoid"
              @positive-click="onCancel(row.id)"
            >
              作废后整单回滚，确认？
              <template #trigger>
                <n-button
                  text
                  type="error"
                  size="small"
                >
                  作废
                </n-button>
              </template>
            </n-popconfirm>
            <n-button
              text
              type="primary"
              size="small"
              @click="openDetail(row.id)"
            >
              详情
            </n-button>
          </span>
        </template>
      </pro-table>
      <div class="flex flex-none items-center justify-between px-[16px] py-[6px]">
        <div class="flex items-center gap-[24px]">
          <span
            v-for="t in listData?.totals"
            :key="t.label"
            class="text-[13px]"
          >
            <span class="text-zinc-500">{{ t.label }}：</span>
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
    </div>
    <div
      v-else
      class="flex min-h-0 flex-1 flex-col"
    >
      <pro-table
        class="min-h-0 flex-1"
        row-key="productId"
        caption="销售商品明细"
        :columns="summaryColumns"
        :data="summaryData?.list ?? []"
        :loading="summaryFetching"
      />
      <div class="flex flex-none justify-center py-[6px]">
        <n-button
          text
          type="primary"
          size="small"
          @click="view = 'orders'"
        >
          单据列表
        </n-button>
      </div>
    </div>

    <invoice-modal
      :open="invoiceModalId != null"
      :order-id="invoiceModalId"
      @close="invoiceModalId = null"
    />
  </list-shell>
</template>
