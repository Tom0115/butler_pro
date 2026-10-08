<script setup lang="ts">
import FieldRow from '@/components/ui/field-row/FieldRow.vue';

defineOptions({ name: 'SaleList' });
import ListShell from '@/components/shells/ListShell.vue';
import SearchBar from '@/components/ui/SearchBar.vue';
import {
  NButton,
  NCheckbox,
  NDatePicker,
  NDropdown,
  NSelect,
  NTag,
  type DropdownOption,
} from 'naive-ui';
import dayjs from 'dayjs';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import {
  SALES_ORDER_STATUS_NAMES,
  type SalesOrderDto,
  type SalesListQuery,
} from '@butler/api-contracts';
import { salesApi } from '@/api/sales';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn, ProRow } from '@/components/ui/pro-table';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import { usePagination } from '@/composables/use-pagination';
import { confirmWithReason } from '@/composables/confirm-with-reason';
import { usePermission } from '@/composables/use-permission';
import { toastSuccess, toastWarning } from '@/api/toast';
import { clodopAvailable, printDeliveryViaClodop } from '@/utils/print/print';
import { markSalePrinted } from '@/utils/print/mark-printed';
import { money } from '@/utils/format';
import { sumText } from '@/utils/money';
import CustomerSelect from '@/components/domain/CustomerSelect.vue';
import { SALES_STATUS_COLOR } from './constants';
import { downloadSalesXlsx } from './export-xlsx';
import InvoiceModal from './InvoiceModal.vue';
import OrderItemsPane from './OrderItemsPane.vue';

/** 销售单列表（3.3）：作废仅管理员 */
const router = useRouter();
const route = useRoute();
const queryClient = useQueryClient();
const { has } = usePermission();
const canVoid = has('sale.void');

const hideCancelled = ref(true);
const keyword = ref('');
// 日期窗口（2026-10-06 布局定稿）：快捷下拉 ↔ 日期选择器双向联动——两个控件都只写
// dateRange，快捷选中态由区间反推（matchShortcut），单数据源零回环：选快捷项立即切对应
// 窗口（滚动窗终点恒为今天——未来无数据；上月固定闭窗）；手改/清空日期快捷项自动脱选回
// "自定义区间"。选项集按本店节奏定制（日结=天、对账=月、资金安排=滚动周）——不设
// 本周/自定义/季度：周概念是办公室节奏、选择器本身就是自定义、季度频率不值占位
type DateShortcut = 'today' | 'yesterday' | 'last7' | 'thisMonth' | 'lastMonth' | 'all';
const DATE_F = 'YYYY-MM-DD';
const SHORTCUT_OPTIONS: Array<{ label: string; value: DateShortcut }> = [
  { label: '今天', value: 'today' },
  { label: '昨天', value: 'yesterday' },
  { label: '近 7 天', value: 'last7' },
  { label: '本月', value: 'thisMonth' },
  { label: '上月', value: 'lastMonth' },
  { label: '全部', value: 'all' },
];
function rangeOf(s: DateShortcut): [string, string] | null {
  const today = dayjs();
  if (s === 'today') return [today.format(DATE_F), today.format(DATE_F)];
  if (s === 'yesterday') {
    const y = today.add(-1, 'day');
    return [y.format(DATE_F), y.format(DATE_F)];
  }
  if (s === 'last7') return [today.add(-6, 'day').format(DATE_F), today.format(DATE_F)];
  if (s === 'thisMonth') return [today.format('YYYY-MM-01'), today.format(DATE_F)];
  if (s === 'lastMonth') {
    const m = today.add(-1, 'month');
    return [m.format('YYYY-MM-01'), m.endOf('month').format(DATE_F)];
  }
  return null; // all = 清空窗口（跨月查旧单）
}
function matchShortcut(r: [string, string] | null): DateShortcut | null {
  if (r == null) return 'all';
  for (const s of SHORTCUT_OPTIONS) {
    if (s.value === 'all') continue;
    const p = rangeOf(s.value);
    if (p != null && p[0] === r[0] && p[1] === r[1]) return s.value;
  }
  return null; // 自定义区间
}
const dateRange = ref<[string, string] | null>(rangeOf('thisMonth'));
const shortcut = ref<DateShortcut | null>('thisMonth');
function onShortcut(v: DateShortcut) {
  shortcut.value = v;
  dateRange.value = rangeOf(v);
  applyDate();
}
function onDateRange(v: [string, string] | null) {
  dateRange.value = v;
  shortcut.value = matchShortcut(v);
  applyDate();
}
// 日期即改即查（2026-10-06 用户定稿）：日期是高频对账窗口，不进表单草稿——变更只补丁
// 应用快照的日期位（其他已应用条件保持原样，不扫入半填草稿），立即回第 1 页
function applyDate() {
  applied.value = { ...applied.value, dateRange: dateRange.value };
  setPage(1);
}
// 开票筛选（D11）：值域混排状态（未开票/待开票/已开票）与票种（普票/专票）——
// 状态管"跟进清单"，票种管"专票台账"，一个下拉两条路都通。
// 筛选下拉"无筛选"态惯例（2026-10-07 用户定稿）：显式"全部"选项（value 'all'，
// formSnapshot 出口折叠为 undefined），不用"不限"占位符 + clearable——空态语义
// 可见可点击；客户例外（远程搜索型，选项区被搜索结果占据，保留"全部客户"占位 + 清除）
const invoiceFilter = ref<string | 'all'>('all');
// 筛选展开态页面持有（行为归组件、布局归页面：SearchBar 只出开关，展开区本页渲染）
const advOpen = ref(false);
const invoiceFilterOptions = [
  { label: '全部', value: 'all' },
  { label: '未开票', value: 'none' },
  { label: '待开票', value: 'pending' },
  { label: '已开票', value: 'invoiced' },
  { label: '普票', value: 'general' },
  { label: '专票', value: 'special' },
];
// 打印状态筛选（2026-10-07）：送货单"未打印"清单——显式"全部"选项惯例；选项值用字符串
// 哨兵（naive Select 值域不含 boolean），快照出口折叠为布尔
const PRINT_FILTER_OPTIONS = [
  { label: '全部', value: 'all' },
  { label: '已打印', value: 'yes' },
  { label: '未打印', value: 'no' },
];
const printedFilter = ref<'all' | 'yes' | 'no'>('all');

// 折叠区结构化筛选（2026-10-07 终版：客户/商品名称/商品编号/规格型号/业务员/状态/开票/打印）：
// 客户精确（CustomerSelect 领域组件，includeDisabled——对账要能选到停用的存量往来客户）；
// 商品名称/编号/规格文本模糊走明细行子查询（快照优先、历史空快照回退档案值）。
// 以上全部为**草稿**——表单模式：填条件不触发查询，点"查询"一次性应用
const filterCustomerId = ref<number | null>(null);
const filterCreatorId = ref<number | 'all'>('all');
const { data: creatorOptionsData } = useQuery({
  queryKey: ['sale', 'creator-options'],
  queryFn: () => salesApi.salesCreatorOptions(),
});
const creatorOptions = computed(() => [
  { label: '全部', value: 'all' },
  ...(creatorOptionsData.value?.list ?? []).map((c) => ({ label: c.name, value: c.id })),
]);

// ---- 表单模式：草稿层（控件绑定）→ 应用快照（唯一进 queryKey 的筛选事实）----
// 查询 = 草稿拷贝进快照 + 回第 1 页；清空 = 草稿全部回默认并立即应用（清空即生效）；
// 徽标从快照算（显示列表真被什么筛着，不显示填到一半的草稿）；日期例外即改即查（见 applyDate）
function formSnapshot() {
  return {
    keyword: keyword.value.trim(),
    hideCancelled: hideCancelled.value,
    customerId: filterCustomerId.value,
    creatorId: filterCreatorId.value === 'all' ? undefined : filterCreatorId.value,
    invoiceFilter: invoiceFilter.value === 'all' ? undefined : invoiceFilter.value,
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
  dateRange.value = rangeOf('thisMonth');
  shortcut.value = 'thisMonth';
  hideCancelled.value = true;
  filterCustomerId.value = null;
  filterCreatorId.value = 'all';
  invoiceFilter.value = 'all';
  printedFilter.value = 'all';
  applyFilters();
}
const activeCount = computed(() => {
  const a = applied.value;
  return [
    // hideCancelled 不计：选中是默认视图态（非收窄条件），反选（看全部含作废）也不算"筛着"
    a.customerId != null,
    a.creatorId != null,
    a.invoiceFilter != null,
    a.printed != null,
  ].filter(Boolean).length;
});
// 草稿待应用（不含日期——日期即改即查无待应用态）：筛选开关点亮提示"有条件填了还没查"
const draftPending = computed(() => {
  const f = formSnapshot();
  const a = applied.value;
  return (Object.keys(f) as Array<keyof typeof f>).some((k) => f[k] !== a[k]);
});

// 隐藏作废单据（2026-10-08 用户定稿，替代状态 select）：勾选默认态；即改即查（与日期同款）
function onHideCancelled(v: boolean) {
  hideCancelled.value = v;
  applyFilters();
}

const { page, pageSize, setPage } = usePagination();

// 列表查询参数（应用快照 → 契约）：列表查询与导出共用一份，防两处漂移（坑⑩同构）
function listQueryParams(p: number, ps: number): SalesListQuery {
  return {
    page: p,
    pageSize: ps,
    hideCancelled: applied.value.hideCancelled || undefined,
    keyword: applied.value.keyword || undefined,
    customerId: applied.value.customerId ?? undefined,
    creatorId: applied.value.creatorId ?? undefined,
    invoiceType:
      applied.value.invoiceFilter === 'general' || applied.value.invoiceFilter === 'special'
        ? applied.value.invoiceFilter
        : undefined,
    invoiceStatus:
      applied.value.invoiceFilter === 'none' ||
      applied.value.invoiceFilter === 'pending' ||
      applied.value.invoiceFilter === 'invoiced'
        ? (applied.value.invoiceFilter as 'none' | 'pending' | 'invoiced')
        : undefined,
    printed: applied.value.printed,
    ...(applied.value.dateRange
      ? { dateFrom: applied.value.dateRange[0], dateTo: applied.value.dateRange[1] }
      : {}),
  };
}

const listQuery = useQuery({
  queryKey: ['sale', 'list', { page, pageSize, applied }],
  queryFn: () => salesApi.salesList(listQueryParams(page.value, pageSize.value)),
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

// 商品明细底窗（2026-10-07 定稿主从联动；2026-10-08 定稿开合与反馈全在列表行上）：
// 行点击 = 选中该单（ProTable activeRowKey 主色浅底高亮）+ 底窗展开；再点同一行 =
// 收起并清高亮；单号链接（整页详情）与操作列已 .stop 防误触
const paneOrder = ref<{ id: number; orderNo: string } | null>(null);
const paneOpen = ref(false);
const activeRowKey = computed(() => (paneOpen.value && paneOrder.value ? paneOrder.value.id : null));
function onRowClick(row: ProRow) {
  if (paneOpen.value && paneOrder.value?.id === row.id) {
    paneOpen.value = false;
    return;
  }
  paneOrder.value = { id: row.id as number, orderNo: row.orderNo as string };
  paneOpen.value = true;
}

// 数据集换集规则（2026-10-08 定稿）：筛选/翻页/排序/重取后，选中单还在当前页则
// 底窗与高亮原样保持；不在（被滤掉/翻走）则自动收起——选择属于可见数据集
watch(
  () => listData.value?.list,
  (rows) => {
    if (paneOpen.value && rows && !rows.some((r) => r.id === paneOrder.value?.id)) {
      paneOpen.value = false;
    }
  },
);

// 打印送货单：C-Lodop 在场静默送打（失败提示并降级），不在直接开打印页（降级渲染器）。
// 两条路径都回写打印状态（意图口径，mark-printed 注释）
async function onPrint(id: number) {
  if (clodopAvailable()) {
    const r = await printDeliveryViaClodop(id);
    if (r === 'printed') {
      toastSuccess('已发送打印');
      markSalePrinted(id);
      return;
    }
    toastWarning('C-Lodop 打印失败，已打开打印页');
  }
  window.open(`/sale/print/${id}`, '_blank');
  markSalePrinted(id);
}

// 开票补录弹窗（D11）：非作废单随时可补录（canEdit 与编辑同口径）
const invoiceModalId = ref<number | null>(null);
function openInvoice(id: number) {
  invoiceModalId.value = id;
}

// ---- 导出 Excel（2026-10-08，REQUIREMENTS 3.6"列表通用导出"首个接入）----
// 当前筛选全量（非当页）分页拉取；列跟表格可见列走（用户显隐调整即时生效，操作列
// 除外）；金额列出数值单元格（会计在 Excel 里可直接加总），其余按列 format 文本化。
const EXPORT_PAGE = 100; // 契约 pageSize 上限
const EXPORT_LIMIT = 5000; // 上限保护：超了提示收窄（对账按月窗天然远小于此）
const exporting = ref(false);
// 结构类型而非 InstanceType<typeof ProTable>——SFC 泛型组件不满足构造器约束
const tableRef = ref<{ getVisibleColumns: () => ProColumn[] } | null>(null);
// 金额列出数值：totalAmount 应收 / grossAmount 折前 / discountAmount 优惠
const AMOUNT_KEYS = new Set(['totalAmount', 'grossAmount', 'discountAmount']);

function exportCellText(row: ProRow, col: { key: string; format?: (row: ProRow) => string }): string | number {
  const r = row as SalesOrderDto;
  if (AMOUNT_KEYS.has(col.key)) {
    if (col.key === 'grossAmount') return Number(sumText(r.totalAmount, r.discountAmount).replace(/[^\d.-]/g, ''));
    return Number(String(r[col.key as keyof SalesOrderDto] ?? '0'));
  }
  if (col.key === 'orderNo') return r.orderNo;
  if (col.key === 'status') return statusViewOf(row).text;
  if (col.key === 'invoiceStatus') {
    const v = invoiceViewOf(row);
    if (v.kind === 'pending') return '待开';
    if (v.kind === 'invoiced') return v.invoiceType === 'special' ? '专票' : '普票';
    return '—';
  }
  if (col.format) return col.format(row);
  return String(r[col.key as keyof SalesOrderDto] ?? '');
}

async function onExport() {
  if (exporting.value) return;
  exporting.value = true;
  try {
    const first = await salesApi.salesList(listQueryParams(1, EXPORT_PAGE));
    if (first.total === 0) {
      toastWarning('当前筛选没有可导出的单据');
      return;
    }
    if (first.total > EXPORT_LIMIT) {
      toastWarning(`命中 ${first.total} 单，超出导出上限 ${EXPORT_LIMIT}——请收窄条件（如按月导出）`);
      return;
    }
    const all = [...first.list];
    for (let p = 2; p <= Math.ceil(first.total / EXPORT_PAGE); p++) {
      all.push(...(await salesApi.salesList(listQueryParams(p, EXPORT_PAGE))).list);
    }
    const cols = (tableRef.value?.getVisibleColumns() ?? []).filter((c) => c.key !== 'actions');
    const aoa: (string | number)[][] = [cols.map((c) => c.title)];
    for (const row of all) aoa.push(cols.map((c) => exportCellText(row, c)));
    const range = applied.value.dateRange ? `${applied.value.dateRange[0]}~${applied.value.dateRange[1]}` : '全部';
    downloadSalesXlsx(aoa, `销售单_${range}.xlsx`);
    toastSuccess(`已导出 ${all.length} 单`);
  } finally {
    exporting.value = false;
  }
}

// 开票 slot 取值：none 降噪 —；pending 橙标"待开"（清单发会计未回的跟进清单）；已开票绿标票种
function invoiceViewOf(row: ProRow): {
  kind: 'none' | 'pending' | 'invoiced';
  invoiceType?: string;
  title?: string;
} {
  const r = row as SalesOrderDto;
  if (r.invoiceStatus == null) return { kind: 'none' };
  if (r.invoiceStatus === 'none') return { kind: 'none' };
  if (r.invoiceStatus === 'pending')
    return { kind: 'pending', title: r.invoiceNo ?? undefined };
  return {
    kind: 'invoiced',
    invoiceType: r.invoiceType === 'special' ? '专票' : '普票',
    title: r.invoiceNo ?? undefined,
  };
}

function statusViewOf(row: ProRow): {
  type: 'default' | 'error' | 'success' | 'warning' | 'info';
  text: string;
} {
  const v = (row as SalesOrderDto).status;
  return { type: SALES_STATUS_COLOR[v!], text: SALES_ORDER_STATUS_NAMES[v!] };
}

// ⋯ 收纳菜单（2026-10-06 布局定稿）：行内只留高频 编辑/打印，低频与危险动作进菜单——
// 危险项（作废）红字 + 分隔线隔开；作废的确认即 confirmWithReason 原因弹窗（带必填
// 原因的确认，旧版外面还套一层 popconfirm 属双重确认，随迁移一并收敛）
function menuOptionsOf(row: ProRow): DropdownOption[] {
  const r = row as SalesOrderDto;
  const opts: DropdownOption[] = [];
  if (r.canEdit) opts.push({ key: 'invoice', label: '开票补录' });
  if (r.status === 'completed') opts.push({ key: 'return', label: '退换货' });
  if (r.canCancel && canVoid) {
    if (opts.length > 0) opts.push({ key: 'divider', type: 'divider' });
    // 危险项红字走函数式 label 自绘 span——naive 选项体不透传 props.class，主题色规则盖继承色
    opts.push({
      key: 'void',
      label: () => h('span', { class: 'text-error' }, '作废'),
    });
  }
  return opts;
}

function onMenuSelect(key: string | number, row: ProRow) {
  const id = (row as SalesOrderDto).id;
  if (key === 'invoice') openInvoice(id);
  else if (key === 'return') router.push(`/sale/return?from=${id}`);
  else if (key === 'void') onCancel(id);
}

const columns = computed<ProColumn[]>(() => [
  { key: 'orderNo', title: '单号', width: 160, slot: 'orderNo' },
  {
    key: 'customerName',
    title: '客户',
    width: 140,
    format: (row) => String(row.customerName ?? '散客'),
  },
  // 金额三连（2026-10-07 列补齐）：应收 = 折后净额（恒现结即实收口径）；折前 = 应收 +
  // 优惠（契约口径 totalAmount + discountAmount，展示层派生）；优惠 = 整单优惠存档
  // （抹零/砍价让利）。折前/优惠默认隐藏（列面板随时开）
  {
    key: 'totalAmount',
    title: '应收金额',
    width: 110,
    align: 'right',
    format: (row) => money(row.totalAmount as string),
  },
  {
    key: 'grossAmount',
    title: '折前金额',
    width: 110,
    align: 'right',
    defaultHidden: true,
    format: (row) => sumText(row.totalAmount as string, row.discountAmount as string),
  },
  {
    key: 'discountAmount',
    title: '优惠金额',
    width: 110,
    align: 'right',
    defaultHidden: true,
    format: (row) => money(row.discountAmount as string),
  },
  { key: 'invoiceStatus', title: '开票', width: 84, align: 'center', slot: 'invoiceStatus' },
  { key: 'status', title: '状态', width: 90, align: 'center', slot: 'status' },
  // 打印状态（2026-10-07）：打印动作回写；编辑重出自动复位——默认隐藏，配"打印"筛选用
  {
    key: 'printed',
    title: '打印',
    width: 84,
    align: 'center',
    defaultHidden: true,
    format: (row) => ((row as SalesOrderDto).printed ? '已打印' : '未打印'),
  },
  { key: 'saleDate', title: '销售日期', width: 110 },
  // 出库时间（系统事实，对账用）默认隐藏——列配置面板随时开（2026-10-06 布局定稿：
  // 默认视图让位数据列，销售日期是人工可补录值）
  {
    key: 'completedAt',
    title: '出库时间',
    width: 150,
    defaultHidden: true,
    format: (row) => String((row as SalesOrderDto).completedAt ?? ''),
  },
  // 制单时间（2026-10-07 列补齐）：与出库时间（业务事实）互补的系统事实
  {
    key: 'createdAt',
    title: '制单时间',
    width: 150,
    defaultHidden: true,
    format: (row) => String((row as SalesOrderDto).createdAt ?? ''),
  },
  { key: 'remark', title: '备注', minWidth: 120, format: (row) => String(row.remark ?? '') },
  { key: 'creatorName', title: '开单人', width: 90, defaultHidden: true },
  // 高频 编辑/打印 行内 + 低频/危险收 ⋯ 菜单；详情靠单号链接（唯一入口）
  {
    key: 'actions',
    title: '操作',
    width: 120,
    align: 'center',
    fixed: 'right',
    slot: 'actions',
  },
]);
</script>

<template>
  <list-shell>
    <template #filter>
      <!-- 检索区（2026-10-06 三轮定稿：行为归组件、布局归页面）——SearchBar 拥有
           搜索 + 筛选开关行为（v-model:open 页面持有）；日期字段行独立左侧；
           展开区（开票筛选，低频收纳）由本页渲染在筛选容器层 = 全宽 + 文档流推挤
           表格，不困在 SearchBar 盒宽里也不走定位 -->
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
            :options="SHORTCUT_OPTIONS"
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
        <div class="flex flex-wrap items-center gap-3">
          <search-bar
            v-model:value="keyword"
            v-model:open="advOpen"
            filterable
            :pending="draftPending"
            placeholder="单号 / 客户 / 发票号 / 商品（拼音，空格分词）"
            :active-count="activeCount"
            @search="applyFilters"
          />
        </div>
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
              allow-clear
              include-disabled
              placeholder="全部客户"
              class="w-[160px]!"
            />
          </field-row>
          <field-row
            label="业务员"
            label-width="72px"
            label-align="right"
          >
            <n-select
              v-model:value="filterCreatorId"
              :options="creatorOptions"
              class="w-[160px]!"
            />
          </field-row>
          <field-row
            label="开票"
            label-width="72px"
            label-align="right"
          >
            <n-select
              v-model:value="invoiceFilter"
              :options="invoiceFilterOptions"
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
          <!-- 操作落点（2026-10-07 用户定稿）：与条件同住一个 wrap 行——放得下就落在
               条件行末尾（ml-auto 右锚），放不下自动另起一行仍右对齐；表单 footer
               范式不变：清空在前、查询 primary 收尾最右 -->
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
    <template #toolbar>
      <n-button
        type="primary"
        @click="router.push('/sale/pos')"
      >
        去开单
      </n-button>
    </template>
    <template #toolbar-right>
      <!-- 导出 Excel：当前筛选全量、列跟表格可见列（3.6 列表通用导出，2026-10-08） -->
      <n-button
        :loading="exporting"
        title="导出 Excel（当前筛选全部单据）"
        @click="onExport"
      >
        <template #icon>
          <ui-icon
            name="download"
            :size="14"
          />
        </template>
      </n-button>
      <n-button @click="() => refetch()">
        <template #icon>
          <ui-icon
            name="refresh"
            :size="14"
          />
        </template>
      </n-button>
    </template>
    <pro-table
      ref="tableRef"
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
      :summary="listData?.totals ?? []"
      summary-label="合计"
      :active-row-key="activeRowKey"
      @row-click="onRowClick"
    >
      <template #orderNo="{ row }">
        <!-- .stop：单号链接是整页详情入口，不让行点击速览抽屉叠开 -->
        <n-button
          text
          type="primary"
          size="small"
          style="padding-left: 0"
          @click.stop="openDetail(row.id)"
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
        <!-- .stop：操作列按钮（编辑/打印/⋯）不触发行点击速览抽屉 -->
        <span
          class="inline-flex items-center gap-2"
          @click.stop
        >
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
            v-if="row.status === 'completed'"
            text
            type="primary"
            size="small"
            @click="onPrint(row.id)"
          >
            打印
          </n-button>
          <n-dropdown
            v-if="menuOptionsOf(row).length > 0"
            trigger="click"
            :options="menuOptionsOf(row)"
            @select="(key: string | number) => onMenuSelect(key, row)"
          >
            <n-button
              text
              type="primary"
              size="small"
              aria-label="更多操作"
            >
              <ui-icon
                name="more-horizontal"
                :size="14"
              />
            </n-button>
          </n-dropdown>
        </span>
      </template>
    </pro-table>

    <!-- 商品明细底窗：主从联动（行点击选中单，底窗显其明细；可拖高可收起） -->
    <order-items-pane
      :order="paneOrder"
      :open="paneOpen"
      @close="paneOpen = false"
    />

    <invoice-modal
      :open="invoiceModalId != null"
      :order-id="invoiceModalId"
      @close="invoiceModalId = null"
    />
  </list-shell>
</template>
