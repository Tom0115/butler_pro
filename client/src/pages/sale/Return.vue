<script setup lang="ts">
defineOptions({ name: 'SaleReturn' });
import ListShell from '@/components/shells/ListShell.vue';
import SearchBar from '@/components/ui/SearchBar.vue';
import SearchBarFilters from '@/components/ui/SearchBarFilters.vue';
import FieldRow from '@/components/ui/field-row/FieldRow.vue';
import { NButton, NCheckbox, NDatePicker, NDropdown, NSelect, NTag } from 'naive-ui';
import type { DropdownOption } from 'naive-ui';
import { h } from 'vue';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import type { SaleReturnDto, SaleReturnListQuery } from '@butler/api-contracts';
import { saleReturnApi } from '@/api/sales';
import CustomerSelect from '@/components/domain/CustomerSelect.vue';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn, ProRow } from '@/components/ui/pro-table';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import { usePagination } from '@/composables/use-pagination';
import {
  DATE_SHORTCUT_OPTIONS,
  useDateWindow,
  type DateShortcut,
} from '@/composables/use-date-shortcuts';
import { toastSuccess, toastWarning } from '@/api/toast';
import { confirmWithReason } from '@/composables/confirm-with-reason';
import { usePermission } from '@/composables/use-permission';
import { markReturnPrinted } from '@/utils/print/mark-printed';
import { clodopAvailable, printReturnViaClodop } from '@/utils/print/print';
import { downloadSalesXlsx } from './export-xlsx';
import ReturnItemsPane from './panes/ReturnItemsPane.vue';
import { money } from '@/utils/format';

/**
 * 销售退货单列表（3.2；2026-10-09 对齐销售列表形态 + 2026-10-10 补齐四件套）：
 * 日期快捷窗（按退货日期 returnDate 业务口径）+ 隐藏作废即改即查；折叠区结构化筛选
 * （客户/经办人/打印）草稿表单模式；主搜索框整单全文检索（单头三字段 + 明细行级/
 * 档案 searchText 含拼音，多词 AND）；表尾合计；行点击主从联动明细底窗；导出 Excel
 *（当前筛选全量、列跟可见列）；打印 C-Lodop 双引擎；操作列 = 打印/编辑/作废 +
 * 作废行「复制退货」。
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

// 操作列（2026-10-10 对齐商品列表分层模式，与销售列表同构）：查看/修改/打印 高频内联
//（顺序固定：查看、修改、打印），作废收「更多」下拉；作废行 = 查看/复制退货 平铺。
// 「更多」按行动态生成：已确认行 = 作废（仅管理员，红字——坑 56：NDropdown 选项体
// 不吃外部 class，函数式 label 自绘）；作废行无菜单项（复制退货已内联平铺）
function moreOptionsOf(row: SaleReturnDto): DropdownOption[] {
  if (row.status !== 'completed') return [];
  if (!canVoid) return [];
  return [{ label: () => h('span', { class: 'text-error' }, '作废'), key: 'void' }];
}

function onMoreSelect(row: SaleReturnDto, key: string | number) {
  if (key === 'void') onVoid(row);
}

// ---- 作废（管理员，2026-10-10 定稿：理由恢复为可填可不填——填了随操作日志留痕，详情单头展示） ----
const { mutate: cancelMutate } = useMutation({
  mutationFn: (args: { id: number; cancelReason: string | null }) =>
    saleReturnApi.saleReturnCancel(args),
  onSuccess: () => {
    toastSuccess('已作废（库存已回滚）');
    void queryClient.invalidateQueries({ queryKey: ['sale'] });
    void queryClient.invalidateQueries({ queryKey: ['product'] });
  },
});

function onVoid(row: SaleReturnDto) {
  if (!row.canCancel) return;
  confirmWithReason({
    title: '作废退货单',
    content: '作废后已回增的库存将被反向扣回，不可恢复。',
    placeholder: '作废理由（可不填）',
    okText: '确认作废',
    required: false,
    onConfirm: (reason) =>
      new Promise<void>((resolve, reject) => {
        cancelMutate({ id: row.id, cancelReason: reason || null }, { onSuccess: () => resolve(), onError: reject });
      }),
  });
}

// 打印退货凭证（241×140）：C-Lodop 在场静默送打（失败提示并降级），不在直接开打印页
//（降级渲染器 PrintReturn.vue）。两条路径都回写打印状态（意图口径，mark-printed 注释）
async function onPrint(id: number) {
  if (clodopAvailable()) {
    const r = await printReturnViaClodop(id);
    if (r === 'printed') {
      toastSuccess('已发送打印');
      markReturnPrinted(id);
      return;
    }
    toastWarning('C-Lodop 打印失败，已打开打印页');
  }
  window.open(`/sale/return/print/${id}`, '_blank');
  markReturnPrinted(id);
}

function openDetail(id: number) {
  router.push(`/sale/return-detail/${id}`);
}

// 明细底窗（2026-10-10 对齐销售列表主从联动）：行点击 = 选中该单（activeRowKey 主色
// 浅底高亮）+ 底窗展开；再点同一行 = 收起并清高亮。单号/原单链接与操作列 .stop 防误触
const paneOrder = ref<{ id: number; orderNo: string } | null>(null);
const paneOpen = ref(false);
const activeRowKey = computed(() =>
  paneOpen.value && paneOrder.value ? paneOrder.value.id : null,
);
function onRowClick(row: ProRow) {
  if (paneOpen.value && paneOrder.value?.id === row.id) {
    paneOpen.value = false;
    return;
  }
  paneOrder.value = { id: row.id as number, orderNo: row.returnNo as string };
  paneOpen.value = true;
}

// 数据集换集规则（与销售列表同款）：筛选/翻页/重取后，选中单不在当前页则底窗与高亮
// 自动收起——选择属于可见数据集
watch(
  () => listData.value?.list,
  (rows) => {
    if (paneOpen.value && rows && !rows.some((r) => r.id === paneOrder.value?.id)) {
      paneOpen.value = false;
    }
  },
);

// ---- 导出 Excel（2026-10-10 对齐销售列表，REQUIREMENTS 3.6 列表通用导出第二个接入）----
// 当前筛选全量（非当页）分页拉取；列跟表格可见列走（操作列除外）；退款金额出数值
// 单元格（Excel 可直接加总），slot 列（状态/打印）与原单空值文本化
const EXPORT_PAGE = 100; // 契约 pageSize 上限
const EXPORT_LIMIT = 5000; // 上限保护：超了提示收窄
const exporting = ref(false);
const tableRef = ref<{ getVisibleColumns: () => ProColumn[] } | null>(null);
const AMOUNT_KEYS = new Set(['returnAmount']);

function exportCellText(
  row: ProRow,
  col: { key: string; format?: (row: ProRow) => string },
): string | number {
  const r = row as SaleReturnDto;
  if (AMOUNT_KEYS.has(col.key)) return Number(String(r[col.key as keyof SaleReturnDto] ?? '0'));
  if (col.key === 'returnNo') return r.returnNo;
  if (col.key === 'customerName') return r.customerName ?? '散客';
  if (col.key === 'salesOrderNo') return r.salesOrderNo ?? '';
  if (col.key === 'status') return r.status === 'completed' ? '已确认' : '已作废';
  if (col.key === 'printed') return r.printed ? '已打印' : '未打印';
  if (col.format) return col.format(row);
  return String(r[col.key as keyof SaleReturnDto] ?? '');
}

async function onExport() {
  if (exporting.value) return;
  exporting.value = true;
  try {
    const first = await saleReturnApi.saleReturnList(listQueryParams(1, EXPORT_PAGE));
    if (first.total === 0) {
      toastWarning('当前筛选没有可导出的单据');
      return;
    }
    if (first.total > EXPORT_LIMIT) {
      toastWarning(
        `命中 ${first.total} 单，超出导出上限 ${EXPORT_LIMIT}——请收窄条件（如按月导出）`,
      );
      return;
    }
    const all = [first.list];
    for (let p = 2; p <= Math.ceil(first.total / EXPORT_PAGE); p++) {
      all.push((await saleReturnApi.saleReturnList(listQueryParams(p, EXPORT_PAGE))).list);
    }
    const rows = all.flat();
    const cols = (tableRef.value?.getVisibleColumns() ?? []).filter((c) => c.key !== 'actions');
    const aoa: (string | number)[][] = [cols.map((c) => c.title)];
    for (const row of rows) aoa.push(cols.map((c) => exportCellText(row, c)));
    const range = applied.value.dateRange
      ? `${applied.value.dateRange[0]}~${applied.value.dateRange[1]}`
      : '全部';
    downloadSalesXlsx(aoa, `退货单_${range}.xlsx`, '退货单');
    toastSuccess(`已导出 ${rows.length} 单`);
  } finally {
    exporting.value = false;
  }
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
    width: 150,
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
          placeholder="退货单号/客户/原单/商品"
          :active-count="activeCount"
          @search="applyFilters"
        />
      </div>
      <search-bar-filters :open="advOpen" layout="col">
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
      </search-bar-filters>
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
      <!-- 导出 Excel：当前筛选全部退货单（3.6 列表通用导出，2026-10-10 对齐销售列表） -->
      <n-button
        :loading="exporting"
        title="导出 Excel（当前筛选全部退货单）"
        @click="onExport"
      >
        <template #icon>
          <ui-icon name="upload" />
        </template>
        导出
      </n-button>
      <n-button @click="() => refetch()">
        <template #icon>
          <ui-icon name="refresh" />
        </template>
      </n-button>
    </template>
    <pro-table
      ref="tableRef"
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
      :active-row-key="activeRowKey"
      @row-click="onRowClick"
    >
      <template #returnNo="{ row }">
        <!-- .stop：单号链接是整页详情入口，不让行点击主从联动叠开 -->
        <n-button
          text
          type="primary"
          size="small"
          style="padding-left: 0"
          @click.stop="openDetail(row.id)"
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
          @click.stop="router.push(`/sale/detail/${row.salesOrderId}`)"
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
        <!-- .stop：操作列按钮不触发行点击主从。已确认 = 查看/修改/打印 + 更多（作废）；
             作废行 = 查看/复制退货 平铺（错单作废重开场景——真实动作不藏菜单） -->
        <span
          class="inline-flex items-center gap-2"
          @click.stop
        >
          <n-button
            text
            type="primary"
            size="small"
            @click="openDetail(row.id)"
          >
            查看
          </n-button>
          <n-button
            v-if="row.canEdit"
            text
            type="primary"
            size="small"
            @click="router.push(`/sale/return-create?edit=${row.id}`)"
          >
            修改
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
            v-if="row.status === 'cancelled'"
            text
            type="primary"
            size="small"
            title="按此单明细重开一张退货单"
            @click="router.push(`/sale/return-create?copyFrom=${row.id}`)"
          >
            复制退货
          </n-button>
          <n-dropdown
            v-if="moreOptionsOf(row).length > 0"
            trigger="click"
            :options="moreOptionsOf(row)"
            @select="(key: string | number) => onMoreSelect(row, key)"
          >
            <n-button
              text
              type="primary"
              size="small"
            >
              更多
            </n-button>
          </n-dropdown>
        </span>
      </template>
    </pro-table>

    <!-- 明细底窗：主从联动（行点击选中退货单，底窗显其明细；可拖高可收起） -->
    <return-items-pane
      :order="paneOrder"
      :open="paneOpen"
      @close="paneOpen = false"
    />
  </list-shell>
</template>
