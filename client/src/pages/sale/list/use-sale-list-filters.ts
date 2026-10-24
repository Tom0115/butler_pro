import { useQuery } from '@tanstack/vue-query';
import type { SalesListQuery } from '@butler/api-contracts';
import { salesApi } from '@/api/sales';
import { dateWindowParams, optionalText, pageParams } from '@/utils/list-query';
import {
  useDateWindow,
  type DateShortcut,
} from '@/composables/use-date-shortcuts';

/**
 * 销售单列表的筛选态与查询参数（自 sale/List.vue 抽出，2026-10-24）。
 *
 * 核心是「表单模式」两层：草稿层（控件直接绑定）→ 应用快照（`applied`，唯一进
 * queryKey 的筛选事实）。填条件不触发查询，点「查询」一次性应用；徽标从快照算
 * （显示列表真被什么筛着，不显示填到一半的草稿）。
 *
 * 两个例外（都是用户定稿的高频即时行为，刻意不进草稿）：
 * - 日期窗口：即改即查（对账高频），只补丁快照的日期位，不扫入其他半填草稿；
 * - 隐藏作废：勾选即应用（默认视图态，非收窄条件，故不计入 activeCount）。
 *
 * @param resetPage 筛选变更后回第 1 页（页面注入 setPage，本文件不持有分页态）
 */
export function useSaleListFilters(resetPage: () => void) {
  const hideCancelled = ref(true);
  const keyword = ref('');

  // 日期窗口：快捷下拉 ↔ 日期选择器双向联动——dateRange 单数据源，快捷选中态由区间反推
  const {
    dateRange,
    shortcut,
    onShortcut: setShortcut,
    onDateRange: setDateRange,
    reset: resetDateWindow,
  } = useDateWindow('thisMonth');
  function onShortcut(v: DateShortcut) {
    setShortcut(v);
    applyDate();
  }
  function onDateRange(v: [string, string] | null) {
    setDateRange(v);
    applyDate();
  }
  // 日期即改即查：只补丁应用快照的日期位（其他已应用条件保持原样），立即回第 1 页
  function applyDate() {
    applied.value = { ...applied.value, dateRange: dateRange.value };
    resetPage();
  }

  // 开票筛选（C8 开票参考）：全部 / 未开票 / 已开票。
  // 筛选下拉「无筛选」态惯例（2026-10-07 用户定稿）：显式「全部」选项（value 'all'，
  // formSnapshot 出口折叠为 undefined），不用「不限」占位符 + clearable——空态语义
  // 可见可点击
  const invoiceFilter = ref<string | 'all'>('all');
  const invoiceFilterOptions = [
    { label: '全部', value: 'all' },
    { label: '已开票', value: 'invoiced' },
    { label: '未开票', value: 'none' },
  ];
  // 打印状态筛选：送货单「未打印」清单——显式「全部」选项惯例；选项值用字符串哨兵
  // （naive Select 值域不含 boolean），快照出口折叠为布尔
  const PRINT_FILTER_OPTIONS = [
    { label: '全部', value: 'all' },
    { label: '已打印', value: 'yes' },
    { label: '未打印', value: 'no' },
  ];
  const printedFilter = ref<'all' | 'yes' | 'no'>('all');

  // 折叠区结构化筛选（2026-10-07 终版：客户/商品名称/商品编号/规格型号/业务员/状态/
  // 开票/打印）：客户精确（CustomerSelect 领域组件，includeDisabled——对账要能选到
  // 停用的存量往来客户）；商品名称/编号/规格文本模糊走明细行子查询（快照优先、历史
  // 空快照回退档案值）。以上全部为**草稿**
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

  // 筛选展开态由页面持有（行为归组件、布局归页面：SearchBar 只出开关，展开区本页渲染）
  const advOpen = ref(false);

  // ---- 表单模式：草稿层 → 应用快照 ----
  // 查询 = 草稿拷贝进快照 + 回第 1 页；清空 = 草稿全部回默认并立即应用（清空即生效）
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
    resetPage();
  }
  function clearFilters() {
    keyword.value = '';
    resetDateWindow();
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
      // hideCancelled 不计：选中是默认视图态（非收窄条件），反选（看全部含作废）也不算「筛着」
      a.customerId != null,
      a.creatorId != null,
      a.invoiceFilter != null,
      a.printed != null,
    ].filter(Boolean).length;
  });
  // 草稿待应用（不含日期——日期即改即查无待应用态）：筛选开关点亮提示「有条件填了还没查」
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

  // 列表查询参数（应用快照 → 契约）：列表查询与导出共用一份，防两处漂移（坑⑩同构）
  function listQueryParams(p: number, ps: number): SalesListQuery {
    return {
      ...pageParams(p, ps),
      hideCancelled: applied.value.hideCancelled || undefined,
      keyword: optionalText(applied.value.keyword),
      customerId: applied.value.customerId ?? undefined,
      creatorId: applied.value.creatorId ?? undefined,
      invoiceStatus:
        applied.value.invoiceFilter === 'none' || applied.value.invoiceFilter === 'invoiced'
          ? (applied.value.invoiceFilter as 'none' | 'invoiced')
          : undefined,
      printed: applied.value.printed,
      ...dateWindowParams(applied.value.dateRange),
    };
  }

  return {
    // 控件绑定（草稿层）
    hideCancelled,
    keyword,
    invoiceFilter,
    invoiceFilterOptions,
    PRINT_FILTER_OPTIONS,
    printedFilter,
    filterCustomerId,
    filterCreatorId,
    creatorOptions,
    advOpen,
    // 日期（即改即查）
    dateRange,
    shortcut,
    onShortcut,
    onDateRange,
    onHideCancelled,
    // 快照与派生
    applied,
    applyFilters,
    clearFilters,
    activeCount,
    draftPending,
    listQueryParams,
  };
}
