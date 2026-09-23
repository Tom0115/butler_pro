<script setup lang="ts">
import ListShell from '@/components/shells/ListShell.vue';

defineOptions({ name: 'ProductList' });
import { NButton, NCheckbox, NDropdown, NModal, NSelect } from 'naive-ui';
import type { DropdownDividerOption, DropdownOption } from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { PRODUCT_STATUS, PRODUCT_STATUS_NAMES } from '@butler/api-contracts';
import type {
  ProductBatchCategoryDto,
  ProductBatchIdsDto,
  ProductBatchPriceFilterDto,
  ProductBatchStatusDto,
  ProductDto,
} from '@butler/api-contracts';
import { productApi } from '@/api/product';
import { catalogApi } from '@/api/catalog';
import { DataTable, useAgGridApi } from '@/components/ui/data-table';
import type { DataTableGridOptions } from '@/components/ui/data-table';
import CategoryCascader from '@/components/domain/CategoryCascader.vue';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import SearchInput from '@/components/ui/SearchInput.vue';
import { usePermission } from '@/composables/use-permission';
import { usePagination } from '@/composables/use-pagination';
import { dialog, toastSuccess, toastWarning } from '@/api/toast';
import { buildProductColumns } from './list/product-columns';
import { ALL_CATEGORY, UNCATEGORIZED } from './category/category-tree-options';
import CategoryPanel from './category/CategoryPanel.vue';
import ProductImportModal from './list/ImportModal.vue';
import ProductDetailDrawer from './list/ProductDetailDrawer.vue';
import BatchPriceModal from './list/batch-price/BatchPriceModal.vue';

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
const { page, pageSize, setPage, pagination } = usePagination();

// ---- 筛选状态：品牌 / 库存 / 商品状态（筛选面板，全部即时生效） ----
// 三个下拉默认选中"全部"选项（哨兵值），查询参数经映射归一为"不过滤"
const ALL_BRAND = -1;
const ALL_STOCK = 'all';
const ALL_STATUS = 'all';
const brandId = ref<number>(ALL_BRAND);
const stock = ref<'in' | 'zero' | typeof ALL_STOCK>(ALL_STOCK);
const status = ref<'enabled' | 'disabled' | typeof ALL_STATUS>(ALL_STATUS);
const advancedOpen = ref(false);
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
const statusOptions: Array<{
  label: string;
  value: typeof ALL_STATUS | 'enabled' | 'disabled';
}> = [
  { label: '全部', value: ALL_STATUS },
  { label: '启用', value: 'enabled' },
  { label: '停用', value: 'disabled' },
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

const listQuery = useQuery({
  queryKey: [
    'product',
    'list',
    {
      page,
      pageSize,
      keywords,
      categoryId,
      uncategorized,
      brandId,
      stock,
      status,
    },
  ],
  queryFn: () =>
    productApi.productList({
      page: page.value,
      pageSize: pageSize.value,
      keywords: keywords.value || undefined,
      categoryId: categoryId.value,
      uncategorized: uncategorized.value || undefined,
      brandId: brandId.value === ALL_BRAND ? undefined : brandId.value,
      stock: stock.value === ALL_STOCK ? undefined : stock.value,
      status: status.value === ALL_STATUS ? undefined : status.value,
    }),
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

const columns = computed(() =>
  buildProductColumns(canManage, canSeeCost, {
    onView: openDetail,
    onEdit: openEdit,
    onCopy: openCopy,
    onToggleStatus: toggleStatus,
    onDelete: confirmDelete,
  }),
);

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
const apiRef = useAgGridApi<ProductDto>();
// 模板会对顶层 ref 自动解包，这里包一层对象把 ShallowRef 本体传给 DataTable
const gridHandle = { apiRef };
const selectedCount = ref(0);

const tableGridOptions: DataTableGridOptions<ProductDto> = {
  rowSelection: {
    mode: 'multiRow',
    checkboxes: true,
    headerCheckbox: true,
    enableClickSelection: false,
  },
  onSelectionChanged: (e) => {
    selectedCount.value = e.api.getSelectedRows().length;
  },
  // 行双击打开详情抽屉（单击不动作防误触）；勾选框列（无 field）与操作列不触发
  onCellDoubleClicked: (e) => {
    if (!e.colDef.field || e.colDef.colId === 'actions') return;
    if (e.data) detailRow.value = e.data;
  },
};

/** 批量操作菜单项：勾选类动作随勾选数启停；批量改价不依赖勾选（可走当前筛选范围） */
type BatchActionKey = 'move-to-category' | 'batch-price' | 'enable' | 'disable' | 'delete';

const batchActions = computed<Array<DropdownOption | DropdownDividerOption>>(() => [
  { label: '移至分类', key: 'move-to-category', disabled: !selectedCount.value },
  {
    label: '批量改价',
    key: 'batch-price',
    disabled: !selectedCount.value && !(listData.value?.total ?? 0),
  },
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

function selectedIds(): number[] {
  return (apiRef.value?.getSelectedRows() ?? []).map((r) => r.id);
}

// 三个批量动作成功后的统一收尾：清多选 + 刷新商品域查询
function afterBatch() {
  apiRef.value?.deselectAll();
  void queryClient.invalidateQueries({ queryKey: ['product'] });
}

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

// ---- 删除：确认后提交；有流水/库存的商品由服务端按 F2 跳过并回报 ----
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
    case 'batch-price':
      openBatchPrice();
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

// ---- 批量改价：向导三步（圈范围 → 定规则 → 预览确认），范围上下文从列表快照带入 ----
const priceModalOpen = ref(false);
const priceContext = ref<{
  rows: ProductDto[];
  filter: ProductBatchPriceFilterDto;
  filterTotal: number;
  sample?: ProductDto;
}>({ rows: [], filter: {}, filterTotal: 0 });

// 与 productList 查询同参的筛选快照（改价 filter 范围与列表所见同源）
function currentPriceFilter(): ProductBatchPriceFilterDto {
  return {
    keywords: keywords.value || undefined,
    categoryId: categoryId.value,
    uncategorized: uncategorized.value || undefined,
    brandId: brandId.value === ALL_BRAND ? undefined : brandId.value,
    stock: stock.value === ALL_STOCK ? undefined : stock.value,
    status: status.value === ALL_STATUS ? undefined : status.value,
  };
}

function openBatchPrice() {
  const rows = apiRef.value?.getSelectedRows() ?? [];
  priceContext.value = {
    rows,
    filter: currentPriceFilter(),
    filterTotal: listData.value?.total ?? 0,
    // 示例行：勾选首行，无勾选退回当前页首行（Step2 规则演算用）
    sample: rows[0] ?? listData.value?.list[0],
  };
  priceModalOpen.value = true;
}

function closeImport() {
  importOpen.value = false;
  void queryClient.invalidateQueries({ queryKey: ['product'] });
}
</script>

<template>
  <div class="flex w-full h-full">
    <category-panel :selected="panelSelected" @update:selected="onPanelSelect" />
    <list-shell>
      <template v-slot:filter>
        <n-flex>
          <search-input
            v-model:value="keywordsDraft"
            placeholder="商品名称 / 编码 / 简拼 / 规格"
            title="支持多关键词空格分隔"
            style="width: 360px"
            @keyup.enter="applySearch"
            @search="applySearch"
          />
          <n-button
            text
            icon-placement="right"
            :type="advancedOpen ? 'primary' : 'default'"
            @click="advancedOpen = !advancedOpen"
          >
            筛选
            <template #icon>
              <ui-icon
                name="chevron-down"
                class="transition-transform duration-200"
                :class="advancedOpen ? 'rotate-180' : undefined"
              />
            </template>
          </n-button>
        </n-flex>
        <div
          v-show="advancedOpen"
          class="flex flex-wrap items-center gap-x-[32px] gap-y-[10px] mt-[12px]"
        >
          <div class="flex items-center gap-[8px]">
            <span class="whitespace-nowrap text-black/65">品牌</span>
            <n-select
              v-model:value="brandId"
              :options="brandOptions"
              :loading="brandsLoading"
              filterable
              style="width: 200px"
              @update:value="onFilterChange"
            />
          </div>
          <div class="flex items-center gap-[8px]">
            <span class="whitespace-nowrap text-black/65">库存</span>
            <n-select
              v-model:value="stock"
              :options="stockOptions"
              style="width: 160px"
              @update:value="onFilterChange"
            />
          </div>
          <div class="flex items-center gap-[8px]">
            <span class="whitespace-nowrap text-black/65">状态</span>
            <n-select
              v-model:value="status"
              :options="statusOptions"
              style="width: 160px"
              @update:value="onFilterChange"
            />
          </div>
        </div>
      </template>
      <template v-slot:toolbar>
        <template v-if="canManage">
          <n-button type="primary" @click="openCreate">
            <template #icon>
              <ui-icon name="plus" :size="14" />
            </template>
            新增商品
          </n-button>
          <n-dropdown trigger="hover" :options="batchActions" @select="onBatchAction">
            <n-button icon-placement="right">
              <template #icon>
                <ui-icon name="chevron-down" />
              </template>
              批量操作{{ selectedCount ? `（${selectedCount}）` : '' }}
            </n-button>
          </n-dropdown>
        </template>
      </template>
      <template v-slot:toolbar-right>
        <n-button @click="importOpen = true">
          <template #icon>
            <ui-icon name="download" />
          </template>
          导入
        </n-button>
        <n-button @click="importOpen = true">
          <template #icon>
            <ui-icon name="upload" />
          </template>
          导出
        </n-button>
        <n-button @click="() => refetch()">
          <template #icon>
            <ui-icon name="refresh" :size="14" />
          </template>
        </n-button>
      </template>
      <data-table
        row-key="id"
        persistence-key="product.list"
        :api-ref="gridHandle.apiRef"
        :grid-options="tableGridOptions"
        :columns="columns"
        :row-data="listData?.list"
        :loading="isFetching"
        :empty-text="keywords && !isFetching ? EMPTY_SEARCH_HINT : undefined"
        :pagination="pagination(listData?.total ?? 0)"
      />
    </list-shell>

    <n-modal v-model:show="batchOpen" preset="card" title="移至分类" style="width: 440px">
      <div class="flex flex-col gap-[12px]">
        <span>已选 {{ batchIds.length }} 个商品，移动到：</span>
        <category-cascader v-model:value="batchTarget" placeholder="选择目标分类（任意级）" />
        <n-checkbox v-model:checked="batchToUncategorized"> 移至未分类（清空分类） </n-checkbox>
      </div>
      <template #footer>
        <div class="flex justify-end gap-[8px]">
          <n-button :disabled="batching" @click="batchOpen = false"> 取消 </n-button>
          <n-button type="primary" :loading="batching" @click="confirmBatchCategory">
            确认
          </n-button>
        </div>
      </template>
    </n-modal>

    <product-import-modal :open="importOpen" @close="closeImport" />

    <product-detail-drawer
      :detail-row="detailRow"
      :can-see-cost="canSeeCost"
      @close="detailRow = null"
      @edit="openDetailEdit"
    />

    <batch-price-modal
      v-model:show="priceModalOpen"
      :selected-rows="priceContext.rows"
      :filter="priceContext.filter"
      :filter-total="priceContext.filterTotal"
      :sample-row="priceContext.sample"
      @success="afterBatch"
    />
  </div>
</template>
