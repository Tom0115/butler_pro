<script setup lang="ts">
defineOptions({ name: 'InventoryStock' });
import ListShell from '@/components/shells/ListShell.vue';
import FieldRow from '@/components/ui/field-row/FieldRow.vue';
import SearchBar from '@/components/ui/SearchBar.vue';
import SearchBarFilters from '@/components/ui/SearchBarFilters.vue';
import StatStrip from '@/components/ui/StatStrip.vue';
import { NCheckbox, NSelect, NTag } from 'naive-ui';
import { useQuery } from '@tanstack/vue-query';
import type { StockItemDto } from '@butler/api-contracts';
import { PRODUCT_STATUS, PRODUCT_STATUS_NAMES } from '@butler/api-contracts';
import { inventoryApi } from '@/api/inventory';
import { masterDataApi } from '@/api/master-data';
import { tagDisabled } from '@/styles/tokens';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn, ProRow } from '@/components/ui/pro-table';
import CategoryCascader from '@/components/domain/CategoryCascader.vue';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import RowActions from '@/components/ui/RowActions.vue';
import StockQuickAdjust from './StockQuickAdjust.vue';
import StockRecordDrawer from './StockRecordDrawer.vue';
import { usePagination } from '@/composables/use-pagination';
import { usePermission } from '@/composables/use-permission';
import { filterBrandOption } from '@/utils/brand-option-filter';
import { EMPTY_SEARCH_HINT } from '@/utils/empty-hint';

/**
 * 实时库存（3.3）：库存是单据的副产品，日常零操作；本页 = 查询 + 行内快捷调整入口——
 * 管理员点「库存」格弹出迷你调整条（StockQuickAdjust，inventory.adjust 权限守卫，
 * 店员无入口纯只读）；检索对齐商品列表（search_text 多词 AND：名称/编码/规格/品牌/
 * 别名/拼音，草稿+应用两态，分类/预警/品牌收筛选展开区，隐藏停用商品/隐藏零库存为
 * 视图开关 checkbox（销售「隐藏作废单据」同款范式）；列：编码、名称、
 * 规格、分类、品牌、单位、库存、补货线、压货线、预警、商品状态（栏头口语化定稿
 * 2026-10-11）——名称/规格独立列（拼接与弱化均为反模式），预警（负红低红高黄），
 * 状态启用绿/停用灰（停用残货默认可见，靠状态列辨识）。
 */

const WARNING_TAG: Record<'negative' | 'low' | 'high', { type: 'error' | 'warning'; text: string }> = {
  negative: { type: 'error', text: '负库存，待补录入库' },
  low: { type: 'error', text: '低于补货线，该进货' },
  high: { type: 'warning', text: '高过压货线，别再进' },
};

// 预警状态 slot 渲染取值（正常 = 无预警灰标）
function warningTagOf(row: ProRow): { type: 'error' | 'warning' | undefined; text: string } {
  const v = row.warningType as StockItemDto['warningType'];
  if (!v) return { type: undefined, text: '正常' };
  return WARNING_TAG[v];
}

const keywordsDraft = ref('');
const keywords = ref('');
const categoryId = ref<number | undefined>();
const advOpen = ref(false);
const { page, pageSize, setPage } = usePagination();

// ---- 筛选状态：预警 / 品牌 / 商品状态（筛选面板，全部即时生效，商品列表同款词汇） ----
// 下拉默认选中"全部"（哨兵值），查询参数经映射归一为"不过滤"；状态默认不过滤——
// 停用残货仍需可见可清（2026-10-11 定稿）
const ALL_WARNING = 'all';
const ALL_BRAND = -1;
const warningFilter = ref<
  'warned' | 'negative' | 'low' | 'high' | 'normal' | typeof ALL_WARNING
>(ALL_WARNING);
const brandId = ref<number>(ALL_BRAND);
// ---- 视图开关（checkbox，即改即查；视图模式不计入筛选徽标，同销售「隐藏作废单据」口径） ----
const hideDisabled = ref(true); // 隐藏停用商品：默认勾选（停用 = 不再卖，默认视图只在售台账；残货清理取消勾选可见）——预警计数口径随其对齐（report 只数启用）
const hideZero = ref(false); // 隐藏零库存：默认不勾（qty=0 是低于补货线的最重档，默认藏会吞掉最急的补货信号；勾选 = 只看账面非零，负库存行照常显示）
function onHideDisabled(v: boolean) {
  hideDisabled.value = v;
  setPage(1);
}
function onHideZero(v: boolean) {
  hideZero.value = v;
  setPage(1);
}
// 已激活高级条件数（非"全部"哨兵值即算）——SearchBar 折叠态徽标（视图开关不计）
const activeFilterCount = computed(
  () =>
    [categoryId.value != null, warningFilter.value !== ALL_WARNING, brandId.value !== ALL_BRAND].filter(
      Boolean,
    ).length,
);
const warningOptions: Array<{
  label: string;
  value: typeof ALL_WARNING | 'warned' | 'negative' | 'low' | 'high' | 'normal';
}> = [
  { label: '全部', value: ALL_WARNING },
  { label: '预警中', value: 'warned' },
  { label: '负库存', value: 'negative' },
  { label: '低于补货线', value: 'low' },
  { label: '高于压货线', value: 'high' },
  { label: '正常', value: 'normal' },
];
const { data: brandList, isFetching: brandsLoading } = useQuery({
  queryKey: ['master-data', 'brand', 'options'],
  queryFn: () => masterDataApi.brandOptions({}),
});
const brandOptions = computed(() => [
  { label: '全部', value: ALL_BRAND },
  ...(brandList.value?.list ?? []).map((b) => ({
    value: b.id,
    label: b.name,
    searchToken: b.searchToken,
  })),
]);
// 品牌在管理页被删除后，筛选残留的 id 无匹配选项（naive 显示裸数字），自动清回"全部"
watch([brandList, brandId], ([list]) => {
  if (
    brandId.value !== ALL_BRAND &&
    brandId.value != null &&
    list &&
    !list.list.some((b) => b.id === brandId.value)
  ) {
    brandId.value = ALL_BRAND;
    setPage(1);
  }
});
function onFilterChange() {
  setPage(1);
}

/** 顶部搜索为"草稿 + 应用"两态（对齐商品列表，2026-10-11）：输入只改草稿，回车应用 */
function applySearch() {
  keywords.value = keywordsDraft.value.trim();
  setPage(1);
}
function onCategoryChange(v: number[] | null) {
  categoryId.value = v?.length ? (v[v.length - 1] as number) : undefined;
  setPage(1);
}

// 待办深链预载（首页「库存预警商品」→ /inventory/stock?warning=…）：读一次路由参数初始化
// 预警筛选并展开面板让筛选状态可发现；值域校验，非法参数忽略
const route = useRoute();
onMounted(() => {
  const w = route.query.warning;
  if (typeof w === 'string' && ['warned', 'negative', 'low', 'high', 'normal'].includes(w)) {
    warningFilter.value = w as 'warned' | 'negative' | 'low' | 'high' | 'normal';
    advOpen.value = true;
  }
});

const { data: listData, isFetching } = useQuery({
  queryKey: ['inventory', 'stock', { page, pageSize, categoryId, keyword: keywords, warningFilter, brandId, hideDisabled, hideZero }],
  queryFn: () =>
    inventoryApi.stockList({
      page: page.value,
      pageSize: pageSize.value,
      categoryId: categoryId.value,
      keyword: keywords.value || undefined,
      warning: warningFilter.value === ALL_WARNING ? undefined : warningFilter.value,
      brandId: brandId.value === ALL_BRAND ? undefined : brandId.value,
      status: hideDisabled.value ? PRODUCT_STATUS.ENABLED : undefined,
      hideZero: hideZero.value || undefined,
    }),
  placeholderData: (prev) => prev,
});

// 空态提示（文案唯一来源 utils/empty-hint，与商品列表共用）

const columns = computed<ProColumn[]>(() => [
  { key: 'productCode', title: '编码', width: 100 },
  // 名称/规格独立列（一等公民，对齐商品列表 product-columns 2026-10-03 定稿：规格 200/110
  // 定宽待遇）；超长省略 + 悬停 title 走表格展示通道；栏头两字以内（2026-10-11 定稿）
  { key: 'productName', title: '名称', width: 160 },
  {
    key: 'spec',
    title: '规格',
    width: 200,
    minWidth: 110,
    format: (row) => String((row as StockItemDto).spec ?? ''),
  },
  { key: 'categoryName', title: '分类', width: 110 },
  {
    key: 'brandName',
    title: '品牌',
    width: 100,
    format: (row) => String((row as StockItemDto).brandName ?? ''),
  },
  { key: 'unitName', title: '单位', width: 70, align: 'center', format: (row) => String(row.unitName ?? '') },
  { key: 'qty', title: '库存', width: 100, align: 'right', slot: 'qty' },
  // 补货线/压货线（2026-10-11 用户定稿口语化叫法，建档表单/详情抽屉/预警标签同词单源）
  { key: 'minStock', title: '补货线', width: 100, align: 'right', format: (row) => String(row.minStock ?? '') },
  { key: 'maxStock', title: '压货线', width: 100, align: 'right', format: (row) => String(row.maxStock ?? '') },
  { key: 'warningType', title: '预警', width: 150, align: 'center', slot: 'warningType' },
  // 商品状态（非裸「状态」）：旁边就是预警列，裸状态会被读成库存/预警状态
  { key: 'status', title: '商品状态', width: 90, align: 'center', slot: 'status' },
  // 操作列（2026-10-12）：流水下钻——库存行的核心追问「这个数怎么来的」就地回答；
  // 流水列表页保留全局审计视角（跨商品查一类动作），两视角并存
  { key: 'actions', title: '操作', width: 80, align: 'center', fixed: 'right', slot: 'actions' },
]);

// ---- 行内快捷调整（3.3 库存调整唯一入口；台账 = 出入库流水按类型「调整」筛选） ----
const perm = usePermission();
const canAdjust = perm.has('inventory.adjust');
const adjustTarget = ref<{ row: StockItemDto; anchor: HTMLElement } | null>(null);

// ---- 流水下钻（2026-10-12）：操作列打开单商品出入库流水抽屉 ----
const recordTarget = ref<{ id: number; name: string; code: string | null; spec: string | null } | null>(null);
function openRecordDrawer(row: StockItemDto) {
  recordTarget.value = {
    id: row.productId,
    name: row.productName,
    code: row.productCode,
    spec: row.spec,
  };
}

function rowActionsOf(row: StockItemDto) {
  return [{ key: 'record', label: '流水', onClick: () => openRecordDrawer(row) }];
}

// 数量格点击：同格再点 = 收起，异格 = 浮条按新锚点重开；触发器 class .qty-adjust-trigger
// 同时是浮条「点外关闭」逻辑的豁免选择器（否则异格切换会先被关一次），改名须两处同步
function toggleAdjust(row: StockItemDto, e: MouseEvent) {
  const anchor = (e.currentTarget as HTMLElement).closest('td');
  if (!anchor) return;
  if (adjustTarget.value?.row.productId === row.productId) {
    adjustTarget.value = null;
    return;
  }
  adjustTarget.value = { row, anchor };
}
</script>

<template>
  <list-shell>
    <template #stat>
      <stat-strip :items="[{ label: '库存总数量', value: listData?.totals?.totalQty ?? '0.00' }]" />
    </template>
    <template #filter>
      <search-bar
        v-model:value="keywordsDraft"
        v-model:open="advOpen"
        filterable
        placeholder="商品名称 / 编码 / 简拼 / 规格"
        title="支持多关键词空格分隔"
        search-width="360px"
        :active-count="activeFilterCount"
        @search="applySearch"
      >
        <!-- 视图开关（销售「隐藏作废单据」同款范式）：常驻搜索旁、即改即查、不计入筛选徽标 -->
        <template #append>
          <n-checkbox
            :checked="hideDisabled"
            class="ml-2"
            @update:checked="onHideDisabled"
          >
            隐藏停用商品
          </n-checkbox>
          <n-checkbox
            :checked="hideZero"
            class="ml-2"
            @update:checked="onHideZero"
          >
            隐藏零库存
          </n-checkbox>
        </template>
      </search-bar>
      <search-bar-filters :open="advOpen">
        <field-row
          label="分类"
          class="text-muted"
        >
          <category-cascader
            placeholder="按分类筛选"
            :value="categoryId != null ? [categoryId] : null"
            style="width: 220px"
            @update:value="onCategoryChange"
          />
        </field-row>
        <field-row
          label="预警"
          class="text-muted"
        >
          <n-select
            v-model:value="warningFilter"
            :options="warningOptions"
            style="width: 140px"
            @update:value="onFilterChange"
          />
        </field-row>
        <field-row
          label="品牌"
          class="text-muted"
        >
          <n-select
            v-model:value="brandId"
            :options="brandOptions"
            :loading="brandsLoading"
            :filter="filterBrandOption"
            filterable
            style="width: 200px"
            @update:value="onFilterChange"
          />
        </field-row>
      </search-bar-filters>
    </template>
    <pro-table
      v-model:page="page"
      v-model:page-size="pageSize"
      row-key="productId"
      persistence-key="inventory.stock"
      caption="实时库存"
      remote
      :columns="columns"
      :data="listData?.list ?? []"
      :loading="isFetching"
      :empty="keywords && !isFetching ? EMPTY_SEARCH_HINT : undefined"
      :pagination="{ mode: 'remote', total: listData?.total ?? 0 }"
    >
      <template #qty="{ row }">
        <button
          v-if="canAdjust"
          type="button"
          class="qty-adjust-trigger"
          :class="{ 'is-open': adjustTarget?.row.productId === (row as StockItemDto).productId }"
          title="点击调整库存"
          @click="toggleAdjust(row as StockItemDto, $event)"
        >
          <span class="qty-text tabular-nums">{{ (row as StockItemDto).qty }}</span>
          <ui-icon
            name="pencil"
            :size="13"
          />
        </button>
        <span
          v-else
          class="tabular-nums"
        >{{ (row as StockItemDto).qty }}</span>
      </template>
      <template #warningType="{ row }">
        <n-tag
          size="small"
          :bordered="false"
          :type="warningTagOf(row).type"
        >
          {{ warningTagOf(row).text }}
        </n-tag>
      </template>
      <!-- 状态 Tag：启用绿 / 停用灰（与商品列表状态列同源同款） -->
      <template #status="{ row }">
        <n-tag
          size="small"
          :bordered="false"
          :type="(row as StockItemDto).status === PRODUCT_STATUS.ENABLED ? 'success' : undefined"
          :color="(row as StockItemDto).status === PRODUCT_STATUS.ENABLED ? undefined : tagDisabled"
        >
          {{ PRODUCT_STATUS_NAMES[(row as StockItemDto).status as keyof typeof PRODUCT_STATUS_NAMES] }}
        </n-tag>
      </template>
      <template #actions="{ row }">
        <row-actions :actions="rowActionsOf(row as StockItemDto)" />
      </template>
    </pro-table>
    <stock-quick-adjust
      :target="adjustTarget"
      @close="adjustTarget = null"
      @adjusted="adjustTarget = null"
    />
    <stock-record-drawer
      :show="recordTarget != null"
      :product="recordTarget"
      @close="recordTarget = null"
    />
  </list-shell>
</template>

<style scoped>
/* 数量格调整入口（inventory.adjust 权限可见）：数量虚线下划线 = 可点暗示，铅笔随行悬停
   显主色（accent 词汇与侧栏 plus 钮 hover 同源）；开启态数量转主色 = 浮条锚点的回指信号 */
.qty-adjust-trigger {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0;
  border: none;
  background: none;
  color: var(--bp-text-body);
  font-size: 13px;
  cursor: pointer;
}

.qty-adjust-trigger .qty-text {
  border-bottom: 1px dashed var(--bp-text-faint);
  padding-bottom: 1px;
}

.qty-adjust-trigger :deep(svg) {
  color: var(--bp-text-faint);
  transition: color 120ms;
}

.qty-adjust-trigger:hover {
  color: var(--bp-text-strong);
}

.qty-adjust-trigger:hover .qty-text {
  border-bottom-color: var(--bp-primary);
}

.qty-adjust-trigger:hover :deep(svg),
.qty-adjust-trigger.is-open :deep(svg) {
  color: var(--bp-primary);
}

.qty-adjust-trigger.is-open .qty-text {
  color: var(--bp-primary);
  border-bottom-color: var(--bp-primary);
}
</style>
