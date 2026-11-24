<script setup lang="ts">
import ListShell from '@/components/shells/ListShell.vue';

defineOptions({ name: 'ProductList' });
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import { NButton, NCheckbox, NModal, NSelect, NTag } from 'naive-ui';
import {
  PAGE_SIZE_MAX,
  PRICE_TARGET,
  PRODUCT_STATUS,
  PRODUCT_STATUS_NAMES,
  type ProductDto,
} from '@butler/api-contracts';
import { productApi } from '@/api/product';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProRow } from '@/components/ui/pro-table';
import FieldRow from '@/components/ui/field-row/FieldRow.vue';
import SearchBar from '@/components/ui/SearchBar.vue';
import SearchBarFilters from '@/components/ui/SearchBarFilters.vue';
import CategoryCascader from '@/components/domain/CategoryCascader.vue';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import RowActions from '@/components/ui/RowActions.vue';
import { usePagination } from '@/composables/use-pagination';
import { toastSuccess, toastWarning } from '@/api/toast';
import { money } from '@/utils/format';
import { useListExport, exportRowsToXlsx } from '@/composables/use-list-export';
import { filterBrandOption } from '@/utils/brand-option-filter';
import { EXPORT_ROW_LIMIT, collectAllPages } from '@/utils/collect-pages';
import { EMPTY_SEARCH_HINT } from '@/utils/empty-hint';
import { buildProductColumns, DISABLED_TAG_COLOR } from './list/product-columns';
import PriceEditCell from './list/PriceEditCell.vue';
import CategoryPanel from './category/CategoryPanel.vue';
import ProductImportWizard from './import/ImportWizard.vue';
import ProductDetailDrawer from './list/ProductDetailDrawer.vue';
import { useProductListFilters } from './list/use-product-list-filters';
import { useProductBatchActions } from './list/use-product-batch-actions';
import { useProductRowActions } from './list/use-product-row-actions';
import { useProductPriceEdit } from './list/use-product-price-edit';

/** 商品管理（3.1）：列表 + 筛选 + 批量操作（移至分类 / 启停 / 删除）+ Excel 批量导入；新建/编辑/复制跳独立页面 form.vue */
const router = useRouter();

// ---------------- 列表状态（筛选层见 use-product-list-filters）----------------
const queryClient = useQueryClient();
const { page, pageSize, setPage, clampTo } = usePagination();
const {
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
} = useProductListFilters(() => setPage(1));

const importOpen = ref(false);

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
      hideDisabled,
    },
  ],
  queryFn: () => productApi.productList(listQueryParams(page.value, pageSize.value)),
  placeholderData: (prev) => prev,
});
const { data: listData, isFetching, refetch } = listQuery;

// 页码回收（2026-11-04 商品域审查）：删行/批量删除后 total 变小，当前页可能已越界——
// 服务端照 skip 返回空数组而分页条仍写「共 N 条」，看着像整页数据丢了（与品牌页同口径）。
watch(
  () => listData.value?.total,
  (t) => clampTo(t),
);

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
const detailId = ref<string | null>(null);
function openDetail(row: ProductDto) {
  detailId.value = row.id;
}
function openDetailEdit(row: ProductDto) {
  detailId.value = null;
  openEdit(row);
}

// ---------------- 行级动作 / 批量动作 / 行内改价（各自一层）----------------
const { confirmDelete, toggleStatus, moreOptionsOf, onMoreSelect, rowActionsOf } =
  useProductRowActions({ onView: openDetail, onEdit: openEdit, onCopy: openCopy });

const columns = computed(() =>
  buildProductColumns({
    onView: openDetail,
    onEdit: openEdit,
    onCopy: openCopy,
    onToggleStatus: toggleStatus,
    onDelete: confirmDelete,
  }),
);

// 已选商品 id（v-model:selected-keys；rowKey=id，跨页保持）——批量层只读不持所有权
const selectedKeys = ref<string[]>([]);

// 筛选变化必须清空选择（2026-11-04 商品域审查，坑 131）：ProTable 受控 selectedKeys 不会随
// 数据/筛选剪枝，切品牌/库存/分类/搜索后仍保留上一视图的 id——批量删除会打到屏幕上一个都
// 看不见的行。翻页保留跨页勾选是显式设计，故 page/pageSize 不在此处；上限由批量层预检兜住。
watch([keywords, categoryId, uncategorized, brandId, stock, hideDisabled, onlyDisabled], () => {
  selectedKeys.value = [];
});
const {
  selectedCount,
  batchActions,
  batchOpen,
  batchIds,
  batchTarget,
  batchToUncategorized,
  batching,
  confirmBatchCategory,
  onBatchAction,
} = useProductBatchActions(selectedKeys);

// 行双击打开详情抽屉（单击不动作防误触）；价格列双击 = 行内改价（PriceEditCell 自持编辑态）、
// 操作列双击无语义——按列 key 豁免（key 由 ProTable 的 row-dblclick 负载给出）
function onRowDblclick(row: ProductDto, _index: number, key: string | undefined) {
  if (!key || key === 'actions') return;
  if (key === 'salePrice' || key === 'purchasePrice') return;
  openDetail(row);
}

const { editingPrice, priceReference, onUpdatePrice } = useProductPriceEdit();

function closeImport() {
  importOpen.value = false;
  void queryClient.invalidateQueries({ queryKey: ['product'] });
}

// ---------------- 导出 Excel（对齐销售/退货单列表：当前筛选全部行 + 当前可见列） ----------------
// 分页拉全量与脚手架在 2026-10-23 收口到 use-list-export / collect-pages。
const { exporting, tableRef, visibleColumns, runExport } = useListExport();

// 价格列导出为数值（Excel 可算），状态列导出中文名，其余走列 format 或原值
function exportCellText(
  row: ProRow,
  col: { key: string; format?: (row: ProRow) => string },
): string | number {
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
  await runExport(async () => {
    const out = await collectAllPages(
      async (p, ps) => {
        const res = await productApi.productList(listQueryParams(p, ps));
        return { rows: res.list, total: res.total, raw: res };
      },
      PAGE_SIZE_MAX,
    );
    if (out.status === 'empty') {
      toastWarning('当前筛选没有可导出的商品');
      return;
    }
    if (out.status === 'over-limit') {
      toastWarning(`命中 ${out.total} 个商品，超出导出上限 ${EXPORT_ROW_LIMIT}——请收窄条件`);
      return;
    }
    await exportRowsToXlsx({
      columns: visibleColumns(),
      rows: out.rows,
      cellText: exportCellText,
      filename: '商品列表.xlsx',
      sheetName: '商品',
    });
    toastSuccess(`已导出 ${out.rows.length} 个商品`);
  });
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
            <n-checkbox
              :checked="onlyDisabled"
              class="ml-3"
              @update:checked="onOnlyDisabled"
            >
              仅看停用商品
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
              :filter="filterBrandOption"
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
          :disabled="!selectedCount"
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
            <ui-icon name="refresh" />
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
            min="0"
            empty-text="—"
            :reference="editingPrice?.rowId === row.id && editingPrice?.field === PRICE_TARGET.SALE ? priceReference : undefined"
            :warn-below="row.purchasePrice != null ? String(row.purchasePrice) : undefined"
            :submit="(v: string | null) => onUpdatePrice(row, 'salePrice', v)"
            @edit-start="editingPrice = { rowId: row.id, field: PRICE_TARGET.SALE }"
            @edit-end="editingPrice = null"
          />
        </template>
        <template #purchasePrice="{ row }">
          <price-edit-cell
            :display="row.purchasePrice != null ? money(row.purchasePrice) : ''"
            :initial="row.purchasePrice ?? ''"
            min="0"
            empty-text="未设置"
            clearable
            :reference="editingPrice?.rowId === row.id && editingPrice?.field === PRICE_TARGET.PURCHASE ? priceReference : undefined"
            :submit="(v: string | null) => onUpdatePrice(row, 'purchasePrice', v)"
            @edit-start="editingPrice = { rowId: row.id, field: PRICE_TARGET.PURCHASE }"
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
        <template #actions="{ row }">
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

    <product-import-wizard
      :open="importOpen"
      @close="closeImport"
    />

    <product-detail-drawer
      :product-id="detailId"
      @close="detailId = null"
      @edit="openDetailEdit"
    />
  </div>
</template>
