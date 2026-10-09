<script setup lang="ts">
defineOptions({ name: 'SaleReturn' });
import ListShell from '@/components/shells/ListShell.vue';
import SearchBar from '@/components/ui/SearchBar.vue';
import FieldRow from '@/components/ui/field-row/FieldRow.vue';
import { NButton, NCheckbox, NDatePicker, NSelect, NTag } from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import type { SaleReturnDto, SaleReturnListQuery } from '@butler/api-contracts';
import { saleReturnApi } from '@/api/sales';
import CustomerSelect from '@/components/domain/CustomerSelect.vue';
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
import { markReturnPrinted } from '@/utils/print/mark-printed';
import { money } from '@/utils/format';

/**
 * 销售退货单列表（3.3；2026-10-09 换货退役 + 对齐销售列表形态定稿，同日路由平迁
 * /sale/return-list + 折叠筛选区）：日期快捷窗（按退货日期 returnDate 业务口径）+
 * 隐藏作废即改即查；折叠区结构化筛选（客户/经办人/打印）为草稿表单模式——填完点查询
 * 一次性应用；表尾合计（单数/退款金额，服务端按筛选全量聚合）。作废（管理员，确认即执行）。
 */
const router = useRouter();
const queryClient = useQueryClient();
const { has } = usePermission();
const canVoid = has('sale.void');
const canPos = has('sale.pos');

// ---- 即改即查：日期窗（returnDate）+ 隐藏作废 ----
const { dateRange, shortcut, onShortcut: setShortcut, onDateRange: setDateRange, reset: resetDateWindow } =
  useDateWindow('thisMonth');
const hideCancelled = ref(true);
const keyword = ref('');

function applyDate() {
  applied.value = { ...applied.value, dateRange: dateRange.value };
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
function onHideCancelled(v: boolean) {
  hideCancelled.value = v;
  applyFilters();
}

// ---- 折叠区草稿筛选：客户（精确，含停用存量往来）/ 经办人（轻端点去重）/ 打印 ----
// 筛选下拉"无筛选"态惯例：显式"全部"选项（value 'all'，快照出口折叠为 undefined），
// 不用占位符 + clearable——空态语义可见可点击（2026-10-07 用户定稿）
const advOpen = ref(false);
const filterCustomerId = ref<number | null>(null);
const filterOperatorId = ref<number | 'all'>('all');
const printedFilter = ref<'all' | 'yes' | 'no'>('all');
const PRINT_FILTER_OPTIONS = [
  { label: '全部', value: 'all' },
  { label: '已打印', value: 'yes' },
  { label: '未打印', value: 'no' },
];
const { data: operatorOptionsData } = useQuery({
  queryKey: ['sale', 'return', 'operator-options'],
  queryFn: () => saleReturnApi.saleReturnOperatorOptions(),
});
const operatorOptions = computed(() => [
  { label: '全部', value: 'all' },
  ...(operatorOptionsData.value?.list ?? []).map((o) => ({ label: o.name, value: o.id })),
]);

// ---- 表单模式：草稿层（控件绑定）→ 应用快照（唯一进 queryKey 的筛选事实）----
// 查询 = 草稿拷贝进快照 + 回第 1 页；清空 = 草稿全回默认并立即生效；徽标从快照算；
// 日期/隐藏作废例外即改即查（applyDate 补丁快照日期位、hideCancelled 整表应用）
function formSnapshot() {
  return {
    keyword: keyword.value.trim(),
    hideCancelled: hideCancelled.value,
    customerId: filterCustomerId.value,
    operatorId: filterOperatorId.value === 'all' ? undefined : filterOperatorId.value,
    printed: printedFilter.value === 'all' ? undefined : printedFilter.value === 'yes',
  };
}
function snapshot() {
  return { ...formSnapshot(), dateRange: dateRange.value };
}
const applied = ref(snapshot());
function applyFilters() {
  applied.value = snapshot();
  setPage(1);
}
function clearFilters() {
  keyword.value = '';
  resetDateWindow();
  hideCancelled.value = true;
  filterCustomerId.value = null;
  filterOperatorId.value = 'all';
  printedFilter.value = 'all';
  applyFilters();
}
const activeCount = computed(() => {
  const a = applied.value;
  // hideCancelled 不计：默认视图态（非收窄条件），与销售列表同口径
  return [a.customerId != null, a.operatorId != null, a.printed != null].filter(Boolean).length;
});
// 草稿待应用（不含日期——日期即改即查无待应用态）：筛选开关点亮提示"有条件填了还没查"
const draftPending = computed(() => {
  const f = formSnapshot();
  const a = applied.value;
  return (Object.keys(f) as Array<keyof typeof f>).some((k) => f[k] !== a[k]);
});

const { page, pageSize, setPage } = usePagination();

const listQuery = useQuery({
  queryKey: ['sale', 'return', 'list', { page, pageSize, applied }],
  queryFn: () => saleReturnApi.saleReturnList(listQueryParams(page.value, pageSize.value)),
  placeholderData: (prev) => prev,
});
const { data: listData, isFetching, refetch } = listQuery;

function listQueryParams(p: number, ps: number): SaleReturnListQuery {
  return {
    page: p,
    pageSize: ps,
    keyword: applied.value.keyword || undefined,
    hideCancelled: applied.value.hideCancelled || undefined,
    customerId: applied.value.customerId ?? undefined,
    operatorId: applied.value.operatorId,
    printed: applied.value.printed,
    ...(applied.value.dateRange
      ? { dateFrom: applied.value.dateRange[0], dateTo: applied.value.dateRange[1] }
      : {}),
  };
}

// ---- 作废（管理员，2026-10-09 对齐销售单：确认即执行，原因留操作日志） ----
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

// 打印退货凭证（241×140 独立打印页）：开页即回写打印状态（意图口径，mark-printed 注释）
function openPrint(id: number) {
  window.open(`/sale/return/print/${id}`, '_blank');
  markReturnPrinted(id);
}

function openDetail(id: number) {
  router.push(`/sale/return-detail/${id}`);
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
  { key: 'returnDate', title: '退货日期', width: 110 },
  { key: 'remark', title: '备注', minWidth: 120, format: (row) => String((row as SaleReturnDto).remark ?? '') },
  { key: 'operatorName', title: '经办人', width: 90, defaultHidden: true },
  { key: 'createdAt', title: '制单时间', width: 150, defaultHidden: true },
  {
    key: 'printed',
    title: '打印',
    width: 84,
    align: 'center',
    defaultHidden: true,
    slot: 'printed',
    format: (row) => ((row as SaleReturnDto).printed ? '已打印' : '未打印'),
  },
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
           SearchBar 右置（filterable 出筛选开关，展开区本页渲染在筛选容器层） -->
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
          v-model:open="advOpen"
          filterable
          :pending="draftPending"
          placeholder="退货单号 / 客户 / 原销售单号"
          :active-count="activeCount"
          @search="applyFilters"
        />
      </div>
      <div
        v-show="advOpen"
        class="mt-3 flex flex-col gap-3"
      >
        <div class="flex flex-wrap items-center gap-x-8 gap-y-2.5">
          <field-row
            label="客户"
            label-width="72px"
            label-align="right"
          >
            <customer-select
              v-model:value="filterCustomerId"
              all-option
              include-disabled
              class="w-[160px]!"
            />
          </field-row>
          <field-row
            label="经办人"
            label-width="72px"
            label-align="right"
          >
            <n-select
              v-model:value="filterOperatorId"
              :options="operatorOptions"
              class="w-[160px]!"
            />
          </field-row>
          <field-row
            label="打印"
            label-width="72px"
            label-align="right"
          >
            <n-select
              v-model:value="printedFilter"
              :options="PRINT_FILTER_OPTIONS"
              class="w-[160px]!"
            />
          </field-row>
          <!-- 操作落点（与销售列表同款）：清空在前、查询 primary 收尾最右 -->
          <div class="ml-auto flex items-center gap-2">
            <n-button @click="clearFilters">
              清空
            </n-button>
            <n-button
              type="primary"
              :loading="isFetching"
              @click="applyFilters"
            >
              查询
            </n-button>
          </div>
        </div>
      </div>
    </template>
    <template #toolbar-right>
      <n-button
        v-if="canPos"
        type="primary"
        @click="router.push('/sale/return-create')"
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
      <template #printed="{ row }">
        <!-- 打印两态 tag（与销售列表同款）：已打印=绿 / 未打印=灰 -->
        <n-tag
          v-if="row.printed"
          type="success"
          size="small"
          :bordered="false"
        >
          已打印
        </n-tag>
        <n-tag
          v-else
          size="small"
          :bordered="false"
        >
          未打印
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
