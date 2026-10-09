<script setup lang="ts">
defineOptions({ name: 'SaleReturn' });
import ListShell from '@/components/shells/ListShell.vue';
import SearchBar from '@/components/ui/SearchBar.vue';
import FieldRow from '@/components/ui/field-row/FieldRow.vue';
import { NButton, NCheckbox, NDatePicker, NSelect, NTag } from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import type { SaleReturnDto } from '@butler/api-contracts';
import { saleReturnApi } from '@/api/sales';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn } from '@/components/ui/pro-table';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import { usePagination } from '@/composables/use-pagination';
import {
  DATE_SHORTCUT_OPTIONS,
  useDateWindow,
  type DateShortcut,
} from '@/composables/use-date-shortcuts';
import { confirmWarning, toastSuccess } from '@/api/toast';
import { usePermission } from '@/composables/use-permission';
import { money } from '@/utils/format';

/**
 * 销售退货列表（3.3；2026-10-09 换货退役 + 对齐销售列表形态定稿）：SearchBar +
 * 日期快捷窗（即改即查）+ 隐藏作废勾选（默认勾选）+ 表尾合计（单数/退款金额，
 * 服务端按筛选全量聚合）。退货低频页无折叠筛选区——关键词（退货单号/客户/原销售单号）
 * 一框够用。作废（管理员，2026-10-09 对齐销售单：警告确认即执行，原因留操作日志）。
 */
const router = useRouter();
const queryClient = useQueryClient();
const { has } = usePermission();
const canVoid = has('sale.void');
const canPos = has('sale.pos');

// ---- 检索态：日期窗 + 隐藏作废 即改即查；关键词 回车/点搜索 应用 ----
const { dateRange, shortcut, onShortcut: setShortcut, onDateRange: setDateRange } =
  useDateWindow('thisMonth');
const hideCancelled = ref(true);
const keyword = ref('');
const appliedKeyword = ref('');

const { page, pageSize, setPage } = usePagination();

function applyDate() {
  setPage(1);
}
function onShortcut(v: DateShortcut) {
  setShortcut(v);
  applyDate();
}
function onDateRange(v: [string, string] | null) {
  setDateRange(v);
  applyDate();
}
function onSearch() {
  appliedKeyword.value = keyword.value.trim();
  setPage(1);
}
function onHideCancelled(v: boolean) {
  hideCancelled.value = v;
  setPage(1);
}

const listQuery = useQuery({
  queryKey: [
    'sale',
    'return',
    'list',
    { page, pageSize, keyword: appliedKeyword, dateRange, hideCancelled },
  ],
  queryFn: () =>
    saleReturnApi.saleReturnList({
      page: page.value,
      pageSize: pageSize.value,
      keyword: appliedKeyword.value || undefined,
      hideCancelled: hideCancelled.value || undefined,
      ...(dateRange.value
        ? { dateFrom: dateRange.value[0], dateTo: dateRange.value[1] }
        : {}),
    }),
  placeholderData: (prev) => prev,
});
const { data: listData, isFetching, refetch } = listQuery;

// ---- 作废（管理员）：确认即执行，库存反向扣回 ----
const { mutate: cancelMutate } = useMutation({
  mutationFn: (id: number) => saleReturnApi.saleReturnCancel({ id, cancelReason: null }),
  onSuccess: () => {
    toastSuccess('已作废（库存已回滚）');
    void queryClient.invalidateQueries({ queryKey: ['sale'] });
    void queryClient.invalidateQueries({ queryKey: ['product'] });
  },
});

function onVoid(row: SaleReturnDto) {
  if (!row.canCancel) return;
  confirmWarning({
    title: '作废退货单',
    content: '作废后已回增的库存将被反向扣回，不可恢复。确认作废？',
    okText: '确认作废',
    onConfirm: () =>
      new Promise<void>((resolve, reject) => {
        cancelMutate(row.id, { onSuccess: () => resolve(), onError: reject });
      }),
  });
}

// 打印退货凭证（241×140，独立打印页）
function openPrint(id: number) {
  window.open(`/sale/return/print/${id}`, '_blank');
}

function openDetail(id: number) {
  router.push(`/sale/return/detail/${id}`);
}

const columns = computed<ProColumn[]>(() => [
  { key: 'returnNo', title: '退货单号', width: 150, slot: 'returnNo' },
  {
    key: 'customerName',
    title: '客户',
    width: 130,
    format: (row) => String((row as SaleReturnDto).customerName ?? '散客'),
  },
  { key: 'salesOrderNo', title: '原销售单', width: 150, slot: 'salesOrderNo' },
  {
    key: 'returnAmount',
    title: '退款金额',
    width: 110,
    align: 'right',
    format: (row) => money((row as SaleReturnDto).returnAmount),
  },
  { key: 'status', title: '状态', width: 84, align: 'center', slot: 'status' },
  { key: 'createdAt', title: '制单时间', width: 150 },
  { key: 'remark', title: '备注', minWidth: 120, format: (row) => String((row as SaleReturnDto).remark ?? '') },
  { key: 'operatorName', title: '经办人', width: 90, defaultHidden: true },
  {
    key: 'actions',
    title: '操作',
    width: 110,
    align: 'center',
    fixed: 'right',
    slot: 'actions',
  },
]);
</script>

<template>
  <list-shell>
    <template #filter>
      <!-- 检索区（对齐销售列表形态）：日期行左侧常驻（快捷窗 + 隐藏作废，即改即查），
           SearchBar 右置（关键词回车/点搜索应用）；退货低频无折叠筛选区 -->
      <div class="flex flex-wrap justify-between gap-3">
        <field-row
          label="单据日期"
          label-width="72px"
          label-align="right"
        >
          <n-date-picker
            :formatted-value="dateRange"
            type="daterange"
            clearable
            class="w-[260px]"
            value-format="yyyy-MM-dd"
            @update:formatted-value="onDateRange"
          />
          <n-select
            :value="shortcut"
            :options="DATE_SHORTCUT_OPTIONS"
            placeholder="自定义区间"
            style="width: 110px"
            @update:value="onShortcut"
          />
          <n-checkbox
            :checked="hideCancelled"
            class="ml-2"
            @update:checked="onHideCancelled"
          >
            隐藏作废单据
          </n-checkbox>
        </field-row>
        <search-bar
          v-model:value="keyword"
          placeholder="退货单号 / 客户 / 原销售单号"
          @search="onSearch"
        />
      </div>
    </template>
    <template #toolbar-right>
      <n-button
        v-if="canPos"
        type="primary"
        @click="router.push('/sale/return/create')"
      >
        <template #icon>
          <ui-icon
            name="plus"
            :size="14"
          />
        </template>
        新建退货
      </n-button>
      <n-button @click="() => refetch()">
        <template #icon>
          <ui-icon name="refresh" />
        </template>
      </n-button>
    </template>
    <pro-table
      v-model:page="page"
      v-model:page-size="pageSize"
      class="min-h-0 flex-1"
      row-key="id"
      persistence-key="sale.return"
      caption="退货单列表"
      remote
      :columns="columns"
      :data="listData?.list ?? []"
      :loading="isFetching"
      :pagination="{ mode: 'remote', total: listData?.total ?? 0 }"
      :summary="listData?.totals ?? []"
      summary-label="合计"
    >
      <template #returnNo="{ row }">
        <n-button
          text
          type="primary"
          size="small"
          style="padding-left: 0"
          @click="openDetail(row.id)"
        >
          {{ row.returnNo }}
        </n-button>
      </template>
      <template #salesOrderNo="{ row }">
        <n-button
          v-if="row.salesOrderId != null"
          text
          type="primary"
          size="small"
          style="padding-left: 0"
          @click="router.push(`/sale/detail/${row.salesOrderId}`)"
        >
          {{ row.salesOrderNo }}
        </n-button>
        <span
          v-else
          class="text-weak"
        >—</span>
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
      <template #actions="{ row }">
        <span class="inline-flex items-center gap-2">
          <n-button
            v-if="row.status === 'completed'"
            text
            type="primary"
            size="small"
            @click="openPrint(row.id)"
          >
            打印
          </n-button>
          <n-button
            v-if="row.canCancel && canVoid"
            text
            type="error"
            size="small"
            @click="onVoid(row)"
          >
            作废
          </n-button>
        </span>
      </template>
    </pro-table>
  </list-shell>
</template>
