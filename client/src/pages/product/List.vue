<script setup lang="ts">
import ListShell from '@/components/shells/ListShell.vue';

defineOptions({ name: 'ProductList' });
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { NButton, NCheckbox, NModal, NSelect, NTag } from 'naive-ui';
import type { DropdownDividerOption, DropdownOption } from 'naive-ui';
import { PRODUCT_STATUS, PRODUCT_STATUS_NAMES } from '@butler/api-contracts';
import type {
  ProductBatchCategoryDto,
  ProductBatchIdsDto,
  ProductBatchStatusDto,
  ProductDto,
} from '@butler/api-contracts';
import { productApi } from '@/api/product';
import { catalogApi } from '@/api/catalog';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn, ProRow } from '@/components/ui/pro-table';
import FieldRow from '@/components/ui/field-row/FieldRow.vue';
import SearchBar from '@/components/ui/SearchBar.vue';
import SearchBarFilters from '@/components/ui/SearchBarFilters.vue';
import CategoryCascader from '@/components/domain/CategoryCascader.vue';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import RowActions from '@/components/ui/RowActions.vue';
import { usePermission } from '@/composables/use-permission';
import { usePagination } from '@/composables/use-pagination';
import { dialog, toastSuccess, toastUndo, toastWarning } from '@/api/toast';
import { money } from '@/utils/format';
import { downloadXlsx } from '@/utils/export-xlsx';
import { buildProductColumns, DISABLED_TAG_COLOR } from './list/product-columns';
import PriceEditCell from './list/PriceEditCell.vue';
import { ALL_CATEGORY, UNCATEGORIZED } from './category/category-tree-options';
import CategoryPanel from './category/CategoryPanel.vue';
import ProductImportModal from './list/ImportModal.vue';
import ProductDetailDrawer from './list/ProductDetailDrawer.vue';

/** 搜索输入无命中时的引导提示（5.4 空结果提示） */
const EMPTY_SEARCH_HINT = '未找到匹配商品，试试用空格分开关键词';

/** 商品管理（3.1）：列表 + 筛选 + 批量操作（移至分类 / 启停 / 删除）+ Excel 批量导入；新建/编辑/复制跳独立页面 form.vue */
const router = useRouter();
const queryClient = useQueryClient();
const { has } = usePermission();
const canManage = has('product.manage');
const canSeeCost = has('product.cost');

// ---------------- 列表状态 ----------------
// 顶部搜索为"草稿 + 应用"两态：输入只改草稿（keywordsDraft），敲回车才应用到查询值（keywords）
const keywordsDraft = ref('');
const keywords = ref('');
const categoryId = ref<number | undefined>();
const uncategorized = ref(false);
const importOpen = ref(false);
const { page, pageSize, setPage } = usePagination();

// ---- 筛选状态：品牌 / 库存（筛选面板，全部即时生效）；商品状态改视图开关见下 ----
// 三个下拉默认选中"全部"选项（哨兵值），查询参数经映射归一为"不过滤"
const ALL_BRAND = -1;
const ALL_STOCK = 'all';
const brandId = ref<number>(ALL_BRAND);
const stock = ref<'in' | 'zero' | typeof ALL_STOCK>(ALL_STOCK);
// ---- 视图开关（checkbox，即改即查；不计入筛选徽标，同实时库存/销售「隐藏作废单据」口径） ----
const hideDisabled = ref(true); // 隐藏停用商品：默认勾选（停用 = 不再卖，默认视图只在售商品；残货清理取消勾选可见）
function onHideDisabled(v: boolean) {
  hideDisabled.value = v;
  setPage(1);
}
// 筛选展开态页面持有（行为归组件、布局归页面：SearchBar 只出开关，展开区本页渲染）
const advOpen = ref(false);
// 已激活的高级条件数（非"全部"哨兵值即算）——SearchBar 折叠态徽标
const activeFilterCount = computed(
  () =>
    [brandId.value !== ALL_BRAND, stock.value !== ALL_STOCK].filter(Boolean).length,
);
const { data: brandList, isFetching: brandsLoading } = useQuery({
  queryKey: ['catalog', 'brand', 'options'],
  queryFn: () => catalogApi.brandOptions({}),
});
const brandOptions = computed(() => [
  { label: '全部', value: ALL_BRAND },
  ...(brandList.value?.list ?? []).map((b) => ({ value: b.id, label: b.name })),
]);
const stockOptions: Array<{ label: string; value: typeof ALL_STOCK | 'in' | 'zero' }> = [
  { label: '全部', value: ALL_STOCK },
  { label: '有库存', value: 'in' },
  { label: '零库存', value: 'zero' },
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
    setPage(1);
  }
});
function onFilterChange() {
  setPage(1);
}
/** 顶部搜索：回车应用草稿 */
function applySearch() {
  keywords.value = keywordsDraft.value.trim();
  setPage(1);
}

// 查询参数组装（列表查询与导出共用同一口径——导出不能自成一套筛选）
function listQueryParams(page: number, pageSize: number) {
  return {
    page,
    pageSize,
    keywords: keywords.value || undefined,
    categoryId: categoryId.value,
    uncategorized: uncategorized.value || undefined,
    brandId: brandId.value === ALL_BRAND ? undefined : brandId.value,
    stock: stock.value === ALL_STOCK ? undefined : stock.value,
    status: hideDisabled.value ? ('enabled' as const) : undefined,
  };
}

const listQuery = useQuery({
  queryKey: ['product', 'list', {
    page,
    pageSize,
    keywords,
    categoryId,
    uncategorized,
    brandId,
    stock,
    hideDisabled,
  }],
  queryFn: () => productApi.productList(listQueryParams(page.value, pageSize.value)),
  placeholderData: (prev) => prev,
});
const { data: listData, isFetching, refetch } = listQuery;

// ---------------- 新建 / 编辑 / 复制：跳独立页面 ----------------
function openCreate() {
  void router.push('/product/create');
}
function openEdit(row: ProductDto) {
  void router.push(`/product/edit/${row.id}`);
}
function openCopy(row: ProductDto) {
  void router.push({ path: '/product/create', query: { copy: String(row.id) } });
}

// ---- 详情抽屉：行双击或操作列"查看"打开，底部编辑跳独立表单页 ----
const detailRow = ref<ProductDto | null>(null);
function openDetail(row: ProductDto) {
  detailRow.value = row;
}
function openDetailEdit(row: ProductDto) {
  detailRow.value = null;
  openEdit(row);
}

const { mutate: deleteMutate } = useMutation({
  mutationFn: (id: number) => productApi.productDelete({ id }),
  onSuccess: () => {
    toastSuccess('删除成功');
    void queryClient.invalidateQueries({ queryKey: ['product'] });
  },
});

// 操作列"删除"确认（下拉内放不下 Popconfirm，与批量删除同用 dialog）
function confirmDelete(row: ProductDto) {
  dialog.warning({
    title: '删除商品',
    content: `删除后不可恢复，确定删除「${row.name}」？`,
    positiveText: '删除',
    negativeText: '取消',
    onPositiveClick: () => deleteMutate(row.id),
  });
}

// 操作列"启停"：复用批量启停接口，单行动作不清空已勾选行
const { mutate: toggleStatusMutate } = useMutation({
  mutationFn: ({ row, next }: { row: ProductDto; next: ProductDto['status'] }) =>
    productApi.productBatchStatus({ ids: [row.id], status: next }),
  onSuccess: (_r, { row, next }) => {
    toastSuccess(`已${PRODUCT_STATUS_NAMES[next]}「${row.name}」`);
    void queryClient.invalidateQueries({ queryKey: ['product'] });
  },
});
function toggleStatus(row: ProductDto) {
  toggleStatusMutate({
    row,
    next:
      row.status === PRODUCT_STATUS.ENABLED ? PRODUCT_STATUS.DISABLED : PRODUCT_STATUS.ENABLED,
  });
}

// 操作列"更多"下拉（复制/启停/删除）——原 AG Grid cellRenderer 的 h() 内联迁为模板 slot
function moreOptionsOf(row: ProductDto): DropdownOption[] {
  return [
    { label: '复制', key: 'copy' },
    { label: row.status === PRODUCT_STATUS.ENABLED ? '停用' : '启用', key: 'toggle-status' },
    { label: '删除', key: 'delete' },
  ];
}

function onMoreSelect(row: ProductDto, key: string | number) {
  if (key === 'copy') openCopy(row);
  else if (key === 'toggle-status') toggleStatus(row);
  else if (key === 'delete') confirmDelete(row);
}

function rowActionsOf(row: ProductDto) {
  return [
    { key: 'view', label: '查看', onClick: () => openDetail(row) },
    { key: 'edit', label: '修改', onClick: () => openEdit(row) },
  ];
}

const columns = computed(() =>
  buildProductColumns(canManage, canSeeCost, {
    onView: openDetail,
    onEdit: openEdit,
    onCopy: openCopy,
    onToggleStatus: toggleStatus,
    onDelete: confirmDelete,
  }),
);

// ---------------- 行选择 + 行事件（ProTable display 形态）----------------

// 已选商品 id（v-model:selected-keys；rowKey=id，跨页保持）
const selectedKeys = ref<number[]>([]);
const selectedCount = computed(() => selectedKeys.value.length);

// 行双击打开详情抽屉（单击不动作防误触）；价格列双击 = 行内改价（PriceEditCell 自持编辑态）、
// 操作列双击无语义——按列 key 豁免（key 由 ProTable 的 row-dblclick 负载给出）
function onRowDblclick(row: ProductDto, _index: number, key: string | undefined) {
  if (!key || key === 'actions') return;
  if (canManage && (key === 'salePrice' || key === 'purchasePrice')) return;
  openDetail(row);
}

// 分类面板联动：ALL_CATEGORY = 全部（不过滤）；UNCATEGORIZED = 未分类；切换回第一页
const panelSelected = computed(() => {
  if (uncategorized.value) return UNCATEGORIZED;
  return categoryId.value ?? ALL_CATEGORY;
});
function onPanelSelect(id: number) {
  categoryId.value = id === ALL_CATEGORY || id === UNCATEGORIZED ? undefined : id;
  uncategorized.value = id === UNCATEGORIZED;
  setPage(1);
}

// ---------------- 批量操作（多选行 → 移至分类 / 启用停用 / 删除） ----------------

// selectedKeys/selectedCount 声明在上方"行选择"区；此处仅批量动作的收口
const selectedIds = (): number[] => selectedKeys.value;

// 三个批量动作成功后的统一收尾：清多选 + 刷新商品域查询
function afterBatch() {
  selectedKeys.value = [];
  void queryClient.invalidateQueries({ queryKey: ['product'] });
}

/** 批量操作菜单项：均依赖勾选行（改价是单品行内操作，不在批量菜单） */
type BatchActionKey = 'move-to-category' | 'enable' | 'disable' | 'delete';

const batchActions = computed<Array<DropdownOption | DropdownDividerOption>>(() => [
  { label: '移至分类', key: 'move-to-category', disabled: !selectedCount.value },
  {
    label: '启用 / 停用',
    key: 'status',
    disabled: !selectedCount.value,
    children: [
      { label: PRODUCT_STATUS_NAMES.enabled, key: 'enable', disabled: !selectedCount.value },
      { label: PRODUCT_STATUS_NAMES.disabled, key: 'disable', disabled: !selectedCount.value },
    ],
  },
  { type: 'divider', key: 'divider' },
  { label: '删除', key: 'delete', disabled: !selectedCount.value },
]);

// ---- 移至分类：弹窗选目标分类 / 移至未分类 ----
const batchOpen = ref(false);
const batchIds = ref<number[]>([]);
const batchTarget = ref<number[] | null>(null);
const batchToUncategorized = ref(false);

function openBatchCategory(ids: number[]) {
  batchIds.value = ids;
  batchTarget.value = null;
  batchToUncategorized.value = false;
  batchOpen.value = true;
}

const { mutate: batchCategoryMutate, isPending: batching } = useMutation({
  mutationFn: (input: ProductBatchCategoryDto) => productApi.productBatchCategory(input),
  onSuccess: (r, input) => {
    toastSuccess(
      `已将 ${r.updated} 个商品移至${input.categoryId == null ? '未分类' : '目标分类'}`,
    );
    batchOpen.value = false;
    afterBatch();
  },
});

function confirmBatchCategory(): boolean {
  const targetId = batchToUncategorized.value
    ? null
    : batchTarget.value?.length
      ? batchTarget.value[batchTarget.value.length - 1]
      : undefined;
  if (targetId === undefined) {
    toastWarning('请选择目标分类，或勾选"移至未分类"');
    return false; // 弹窗保持
  }
  batchCategoryMutate({ ids: batchIds.value, categoryId: targetId });
  return true;
}

// ---- 启用 / 停用：可逆操作，不弹确认 ----
const { mutate: batchStatusMutate } = useMutation({
  mutationFn: (input: ProductBatchStatusDto) => productApi.productBatchStatus(input),
  onSuccess: (r, input) => {
    toastSuccess(`已${PRODUCT_STATUS_NAMES[input.status]} ${r.updated} 个商品`);
    afterBatch();
  },
});

// ---- 删除：确认后提交；有流水/库存的商品由服务端按 D2 跳过并回报 ----
const { mutate: batchDeleteMutate } = useMutation({
  mutationFn: (input: ProductBatchIdsDto) => productApi.productBatchDelete(input),
  onSuccess: (r) => {
    if (r.deleted) toastSuccess(`已删除 ${r.deleted} 个商品`);
    if (r.skipped.length) {
      const names = r.skipped
        .slice(0, 3)
        .map((s) => s.name)
        .join('、');
      const more = r.skipped.length > 3 ? ` 等 ${r.skipped.length} 个商品` : '';
      toastWarning(`${names}${more}有出入库流水或库存，未删除；可改为停用`);
    }
    afterBatch();
  },
});

function confirmBatchDelete(ids: number[]) {
  dialog.warning({
    title: '批量删除商品',
    content: `确定删除已选的 ${ids.length} 个商品？有出入库流水或库存的商品会被跳过。`,
    positiveText: '删除',
    negativeText: '取消',
    onPositiveClick: () => batchDeleteMutate({ ids }),
  });
}

function onBatchAction(key: string | number) {
  const ids = selectedIds();
  if (!ids.length) return;
  switch (key as BatchActionKey) {
    case 'move-to-category':
      openBatchCategory(ids);
      break;
    case 'enable':
      batchStatusMutate({ ids, status: PRODUCT_STATUS.ENABLED });
      break;
    case 'disable':
      batchStatusMutate({ ids, status: PRODUCT_STATUS.DISABLED });
      break;
    case 'delete':
      confirmBatchDelete(ids);
      break;
  }
}

// ---- 行内快速改价（双击价格格 → 输新价 → 回车/失焦保存）：失败 reject 由格组件保持编辑态 ----
const { mutateAsync: updatePriceAsync } = useMutation({
  mutationFn: (input: {
    id: number;
    field: 'salePrice' | 'purchasePrice';
    from: string | null;
    value: string;
  }) => productApi.productUpdatePrice({ id: input.id, [input.field]: input.value }),
  onSuccess: (updated, input) => {
    const label = input.field === 'salePrice' ? '售价' : '进货价';
    // 首填场景（from 为 null，如进货价未设置）无法"撤销回未设置"，不带撤销按钮
    if (input.from == null) {
      toastSuccess(`已设置${label}「${updated.name}」`);
    } else {
      toastUndo(`已改${label}「${updated.name}」${input.from} → ${updated[input.field]}`, () => {
        productApi
          .productUpdatePrice({ id: input.id, [input.field]: input.from })
          .then((restored) => {
            toastSuccess(`已撤销，${label}恢复为 ${restored[input.field]}`);
            void queryClient.invalidateQueries({ queryKey: ['product'] });
          })
          // 撤销失败的提示由拦截器统一 toast，静默吞掉 reject
          .catch(() => {});
      });
    }
    void queryClient.invalidateQueries({ queryKey: ['product'] });
  },
});

async function onUpdatePrice(
  row: ProductDto,
  field: 'salePrice' | 'purchasePrice',
  value: string,
): Promise<void> {
  await updatePriceAsync({ id: row.id, field, from: row[field], value });
}

// ---- 编辑态参考：进入编辑态拉价格历史（与详情抽屉同 queryKey 共享缓存），
// popover 展示该字段最近一次调价；成交参考用「上次调价」而非成本/毛利（不做成本体系） ----
const editingPrice = ref<{ rowId: number; field: 'sale' | 'purchase' } | null>(null);
const priceHistoryQuery = useQuery({
  queryKey: computed(() => ['product', 'price-history', editingPrice.value?.rowId ?? null]),
  queryFn: () => productApi.productPriceHistory({ id: editingPrice.value!.rowId }),
  enabled: computed(() => editingPrice.value != null),
});
const priceReference = computed(() => {
  const q = editingPrice.value;
  if (!q) return '';
  const latest = (priceHistoryQuery.data.value?.list ?? []).find((r) => r.target === q.field);
  if (!latest) return '暂无调价记录';
  const day = latest.createdAt.slice(5, 10);
  const who = latest.username ? ` ${latest.username}` : '';
  return latest.fromPrice == null
    ? `建档价 ${latest.toPrice} · ${day}${who}`
    : `上次调价 ${latest.fromPrice}→${latest.toPrice} · ${day}${who}`;
});

function closeImport() {
  importOpen.value = false;
  void queryClient.invalidateQueries({ queryKey: ['product'] });
}

// ---------------- 导出 Excel（对齐销售/退货单列表：当前筛选全部行 + 当前可见列） ----------------
const EXPORT_PAGE = 100; // 契约 pageSize 上限
const EXPORT_LIMIT = 5000; // 上限保护：超了提示收窄条件
const exporting = ref(false);
// 结构类型而非 InstanceType<typeof ProTable>——SFC 泛型组件不满足构造器约束
const tableRef = ref<{ getVisibleColumns: () => ProColumn[] } | null>(null);

// 价格列导出为数值（Excel 可算），状态列导出中文名，其余走列 format 或原值
function exportCellText(row: ProRow, col: { key: string; format?: (row: ProRow) => string }): string | number {
  const r = row as ProductDto;
  if (col.key === 'salePrice' || col.key === 'purchasePrice') {
    const v = r[col.key];
    return v == null ? '' : Number(v);
  }
  if (col.key === 'status') return PRODUCT_STATUS_NAMES[r.status];
  if (col.format) return col.format(row);
  return String(r[col.key as keyof ProductDto] ?? '');
}

async function onExport() {
  if (exporting.value) return;
  exporting.value = true;
  try {
    const first = await productApi.productList(listQueryParams(1, EXPORT_PAGE));
    if (first.total === 0) {
      toastWarning('当前筛选没有可导出的商品');
      return;
    }
    if (first.total > EXPORT_LIMIT) {
      toastWarning(`命中 ${first.total} 个商品，超出导出上限 ${EXPORT_LIMIT}——请收窄条件`);
      return;
    }
    const all = [...first.list];
    for (let p = 2; p <= Math.ceil(first.total / EXPORT_PAGE); p++) {
      all.push(...(await productApi.productList(listQueryParams(p, EXPORT_PAGE))).list);
    }
    const cols = (tableRef.value?.getVisibleColumns() ?? []).filter((c) => c.key !== 'actions');
    const aoa: (string | number)[][] = [cols.map((c) => c.title)];
    for (const row of all) aoa.push(cols.map((c) => exportCellText(row, c)));
    await downloadXlsx(aoa, '商品列表.xlsx', '商品');
    toastSuccess(`已导出 ${all.length} 个商品`);
  } finally {
    exporting.value = false;
  }
}
</script>

<template>
  <div class="flex w-full h-full">
    <category-panel
      :selected="panelSelected"
      @update:selected="onPanelSelect"
    />
    <list-shell>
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
          <!-- 视图开关（实时库存/销售「隐藏作废单据」同款范式）：常驻搜索旁、即改即查、不计入筛选徽标 -->
          <template #append>
            <n-checkbox
              :checked="hideDisabled"
              class="ml-2"
              @update:checked="onHideDisabled"
            >
              隐藏停用商品
            </n-checkbox>
          </template>
        </search-bar>
        <search-bar-filters :open="advOpen">
          <field-row
            label="品牌"
            class="text-muted"
          >
            <n-select
              v-model:value="brandId"
              :options="brandOptions"
              :loading="brandsLoading"
              filterable
              style="width: 200px"
              @update:value="onFilterChange"
            />
          </field-row>
          <field-row
            label="库存"
            class="text-muted"
          >
            <n-select
              v-model:value="stock"
              :options="stockOptions"
              style="width: 160px"
              @update:value="onFilterChange"
            />
          </field-row>
        </search-bar-filters>
      </template>
      <template #toolbar>
        <template v-if="canManage">
          <n-button
            type="primary"
            @click="openCreate"
          >
            <template #icon>
              <ui-icon
                name="plus"
                :size="14"
              />
            </template>
            新增商品
          </n-button>
          <n-dropdown
            trigger="hover"
            :options="batchActions"
            @select="onBatchAction"
          >
            <n-button icon-placement="right">
              <template #icon>
                <ui-icon name="chevron-down" />
              </template>
              批量操作{{ selectedCount ? `（${selectedCount}）` : '' }}
            </n-button>
          </n-dropdown>
        </template>
      </template>
      <template #toolbar-right>
        <n-button @click="importOpen = true">
          <template #icon>
            <ui-icon name="download" />
          </template>
          导入
        </n-button>
        <n-button
          :loading="exporting"
          title="导出 Excel（当前筛选全部商品）"
          @click="onExport"
        >
          <template #icon>
            <ui-icon name="upload" />
          </template>
          导出
        </n-button>
        <n-button @click="() => refetch()">
          <template #icon>
            <ui-icon
              name="refresh"
            />
          </template>
        </n-button>
      </template>
      <pro-table
        ref="tableRef"
        v-model:selected-keys="selectedKeys"
        v-model:page="page"
        v-model:page-size="pageSize"
        row-key="id"
        persistence-key="product.list"
        selectable
        remote
        :columns="columns"
        :data="listData?.list ?? []"
        :loading="isFetching"
        :empty="keywords && !isFetching ? EMPTY_SEARCH_HINT : undefined"
        :pagination="{ mode: 'remote', total: listData?.total ?? 0 }"
        caption="商品列表"
        @row-dblclick="onRowDblclick"
      >
        <!-- 行内快速改价（双击价格格 → 输新价 → 回车/失焦保存；失败 reject 保持编辑态）。
             编辑态参考行 = 最近一次调价（popover 浮格上方）；售价低于进货价警示但不拦提交 -->
        <template #salePrice="{ row }">
          <price-edit-cell
            :display="row.salePrice != null ? money(row.salePrice) : ''"
            :initial="row.salePrice ?? ''"
            min="0.01"
            empty-text="—"
            :reference="editingPrice?.rowId === row.id && editingPrice?.field === 'sale' ? priceReference : undefined"
            :warn-below="canSeeCost && row.purchasePrice != null ? String(row.purchasePrice) : undefined"
            :submit="(v: string) => onUpdatePrice(row, 'salePrice', v)"
            @edit-start="editingPrice = { rowId: row.id, field: 'sale' }"
            @edit-end="editingPrice = null"
          />
        </template>
        <template
          v-if="canSeeCost"
          #purchasePrice="{ row }"
        >
          <price-edit-cell
            :display="row.purchasePrice != null ? money(row.purchasePrice) : ''"
            :initial="row.purchasePrice ?? ''"
            min="0.01"
            empty-text="未设置"
            :reference="editingPrice?.rowId === row.id && editingPrice?.field === 'purchase' ? priceReference : undefined"
            :submit="(v: string) => onUpdatePrice(row, 'purchasePrice', v)"
            @edit-start="editingPrice = { rowId: row.id, field: 'purchase' }"
            @edit-end="editingPrice = null"
          />
        </template>
        <!-- 状态 Tag：启用绿 / 停用灰（DISABLED_TAG_COLOR 与详情抽屉共用） -->
        <template #status="{ row }">
          <n-tag
            size="small"
            :bordered="false"
            :type="row.status === PRODUCT_STATUS.ENABLED ? 'success' : undefined"
            :color="row.status === PRODUCT_STATUS.ENABLED ? undefined : DISABLED_TAG_COLOR"
          >
            {{ PRODUCT_STATUS_NAMES[row.status as keyof typeof PRODUCT_STATUS_NAMES] }}
          </n-tag>
        </template>
        <!-- 操作列（固定右侧）：查看/修改 高频内联，低频动作（复制/启停/删除）收进"更多"下拉 -->
        <template
          v-if="canManage"
          #actions="{ row }"
        >
          <row-actions
            :actions="rowActionsOf(row as ProductDto)"
            :more="moreOptionsOf(row as ProductDto)"
            :gap="3"
            @more-select="(key: string | number) => onMoreSelect(row as ProductDto, key)"
          />
        </template>
      </pro-table>
    </list-shell>

    <n-modal
      v-model:show="batchOpen"
      preset="card"
      title="移至分类"
      style="width: 440px"
    >
      <div class="flex flex-col gap-3">
        <span>已选 {{ batchIds.length }} 个商品，移动到：</span>
        <category-cascader
          v-model:value="batchTarget"
          placeholder="选择目标分类（任意级）"
        />
        <n-checkbox v-model:checked="batchToUncategorized">
          移至未分类（清空分类）
        </n-checkbox>
      </div>
      <template #footer>
        <div class="flex justify-end gap-2">
          <n-button
            :disabled="batching"
            @click="batchOpen = false"
          >
            取消
          </n-button>
          <n-button
            type="primary"
            :loading="batching"
            @click="confirmBatchCategory"
          >
            确认
          </n-button>
        </div>
      </template>
    </n-modal>

    <product-import-modal
      :open="importOpen"
      @close="closeImport"
    />

    <product-detail-drawer
      :detail-row="detailRow"
      :can-see-cost="canSeeCost"
      @close="detailRow = null"
      @edit="openDetailEdit"
    />
  </div>
</template>
