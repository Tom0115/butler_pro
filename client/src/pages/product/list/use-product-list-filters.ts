import { useQuery } from '@tanstack/vue-query';
import { PRODUCT_STATUS, PRODUCT_STOCK_FILTER, type ProductStockFilter } from '@butler/api-contracts';
import { dictionariesApi } from '@/api/dictionaries';
import { optionalText, pageParams } from '@/utils/list-query';
import { ALL_CATEGORY, UNCATEGORIZED } from '../category/category-tree-options';

/** 商品管理筛选层（商品列表 2026-10-24 拆分）：关键词草稿/应用双态 + 分类 + 品牌/库存筛选
 *
 * 与销售列表不同，本页是「关键词草稿 + 应用」+ 「下拉即改即查」两种模式并存：
 * 顶部搜索防抖走草稿（回车才查），品牌/库存/隐藏停用是下拉与视图开关，改即查。
 * 分页态归页面（usePagination 在页面里），故这里只收 resetPage 回调，不持分页 ref。
 */
export function useProductListFilters(resetPage: () => void) {
  // 顶部搜索为"草稿 + 应用"两态：输入只改草稿（keywordsDraft），敲回车才应用到查询值（keywords）
  const keywordsDraft = ref('');
  const keywords = ref('');
  const categoryId = ref<string | undefined>();
  const uncategorized = ref(false);

  // ---- 筛选状态：品牌 / 库存（筛选面板，全部即时生效）；商品状态改视图开关见下 ----
  // 三个下拉默认选中"全部"选项（哨兵值），查询参数经映射归一为"不过滤"
  const ALL_BRAND = '__all_brand';
  const ALL_STOCK = 'all';
  const brandId = ref<string>(ALL_BRAND);
  const stock = ref<ProductStockFilter | typeof ALL_STOCK>(ALL_STOCK);

  // ---- 视图开关（checkbox，即改即查；不计入筛选徽标，同实时库存/销售「隐藏作废单据」口径）----
  // 隐藏停用商品：默认勾选（停用 = 不再卖，默认视图只在售商品；残货清理取消勾选可见）
  const hideDisabled = ref(true);
  function onHideDisabled(v: boolean) {
    hideDisabled.value = v;
    if (v) onlyDisabled.value = false;
    resetPage();
  }

  // 仅看停用商品：与「隐藏停用」互斥的另一个视图开关（默认不勾）
  const onlyDisabled = ref(false);
  function onOnlyDisabled(v: boolean) {
    onlyDisabled.value = v;
    if (v) hideDisabled.value = false;
    resetPage();
  }

  // 筛选展开态页面持有（行为归组件、布局归页面：SearchBar 只出开关，展开区本页渲染）
  const advOpen = ref(false);

  // 已激活的高级条件数（非"全部"哨兵值即算）——SearchBar 折叠态徽标
  const activeFilterCount = computed(
    () =>
      [brandId.value !== ALL_BRAND, stock.value !== ALL_STOCK, onlyDisabled.value].filter(Boolean)
        .length,
  );

  const { data: brandList, isFetching: brandsLoading } = useQuery({
    queryKey: ['dictionaries', 'brand', 'options'],
    queryFn: () => dictionariesApi.brandOptions({ includeDisabled: true }),
  });
  const brandOptions = computed(() => [
    { label: '全部', value: ALL_BRAND },
    ...(brandList.value?.list ?? []).map((b) => ({
      value: b.id,
      label: b.name,
      searchToken: b.searchToken,
    })),
  ]);
  const stockOptions: Array<{ label: string; value: typeof ALL_STOCK | ProductStockFilter }> = [
    { label: '全部', value: ALL_STOCK },
    { label: '有库存', value: PRODUCT_STOCK_FILTER.IN },
    { label: '零库存', value: PRODUCT_STOCK_FILTER.ZERO },
    { label: '负库存', value: PRODUCT_STOCK_FILTER.NEGATIVE },
  ];

  // 品牌在管理页被删除后，筛选残留的 id 无匹配选项（naive 显示裸数字），自动清回"全部"
  watch([brandList, brandId], ([list]) => {
    if (
      brandId.value !== ALL_BRAND &&
      brandId.value != null &&
      list &&
      !list.list.some((b) => b.id === brandId.value)
    ) {
      brandId.value = ALL_BRAND;
      resetPage();
    }
  });

  function onFilterChange() {
    resetPage();
  }

  /** 顶部搜索：回车应用草稿 */
  function applySearch() {
    keywords.value = keywordsDraft.value.trim();
    resetPage();
  }

  // 查询参数组装（列表查询与导出共用同一口径——导出不能自成一套筛选）
  function listQueryParams(page: number, pageSize: number) {
    return {
      ...pageParams(page, pageSize),
      keywords: optionalText(keywords.value),
      categoryId: categoryId.value,
      uncategorized: uncategorized.value || undefined,
      brandId: brandId.value === ALL_BRAND ? undefined : brandId.value,
      stock: stock.value === ALL_STOCK ? undefined : stock.value,
      status: hideDisabled.value
        ? PRODUCT_STATUS.ENABLED
        : onlyDisabled.value
          ? PRODUCT_STATUS.DISABLED
          : undefined,
    };
  }

  // 分类面板联动：ALL_CATEGORY = 全部（不过滤）；UNCATEGORIZED = 未分类；切换回第一页
  const panelSelected = computed(() => {
    if (uncategorized.value) return UNCATEGORIZED;
    return categoryId.value ?? ALL_CATEGORY;
  });
  function onPanelSelect(id: string) {
    categoryId.value = id === ALL_CATEGORY || id === UNCATEGORIZED ? undefined : id;
    uncategorized.value = id === UNCATEGORIZED;
    resetPage();
  }

  return {
    keywordsDraft,
    keywords,
    categoryId,
    uncategorized,
    hideDisabled,
    onlyDisabled,
    advOpen,
    activeFilterCount,
    brandId,
    stock,
    brandOptions,
    brandsLoading,
    stockOptions,
    applySearch,
    onFilterChange,
    onHideDisabled,
    onOnlyDisabled,
    listQueryParams,
    panelSelected,
    onPanelSelect,
  };
}
