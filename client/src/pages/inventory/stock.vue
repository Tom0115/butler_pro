<script setup lang="ts">
defineOptions({ name: 'InventoryStock' });
import ListShell from '@/components/shells/ListShell.vue';
import SearchBar from '@/components/ui/SearchBar.vue';
import StatStrip from '@/components/ui/StatStrip.vue';
import { NTag } from 'naive-ui';
import { useQuery } from '@tanstack/vue-query';
import type { StockItemDto } from '@butler/api-contracts';
import { inventoryApi } from '@/api/inventory';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn, ProRow } from '@/components/ui/pro-table';
import CategoryCascader from '@/components/domain/CategoryCascader.vue';
import { useDebounced } from '@/composables/use-debounced';
import { usePagination } from '@/composables/use-pagination';

/**
 * 实时库存（3.4）：库存是单据的副产品，本页只读展示——
 * 按分类筛选，列：商品、库存数量、库存下限、预警状态（负红低红高黄）。
 */

const WARNING_TAG: Record<'negative' | 'low' | 'high', { type: 'error' | 'warning'; text: string }> = {
  negative: { type: 'error', text: '负库存，待补录入库' },
  low: { type: 'error', text: '低于下限，该进货' },
  high: { type: 'warning', text: '高于上限，积压' },
};

// 预警状态 slot 渲染取值（正常 = 无预警灰标）
function warningTagOf(row: ProRow): { type: 'error' | 'warning' | undefined; text: string } {
  const v = row.warningType as StockItemDto['warningType'];
  if (!v) return { type: undefined, text: '正常' };
  return WARNING_TAG[v];
}

const categoryId = ref<number | undefined>();
const keyword = ref('');
const debouncedKeyword = useDebounced(keyword);
const { page, pageSize, setPage } = usePagination();

const { data: listData, isFetching } = useQuery({
  queryKey: ['inventory', 'stock', { page, pageSize, categoryId, keyword: debouncedKeyword }],
  queryFn: () =>
    inventoryApi.stockList({
      page: page.value,
      pageSize: pageSize.value,
      categoryId: categoryId.value,
      keyword: debouncedKeyword.value || undefined,
    }),
  placeholderData: (prev) => prev,
});

const columns = computed<ProColumn[]>(() => [
  { key: 'productCode', title: '商品编码', width: 100 },
  {
    key: 'productName',
    title: '商品名称',
    minWidth: 160,
    format: (row) => {
      const r = row as StockItemDto;
      return r.spec ? `${r.productName ?? ''}（${r.spec}）` : String(r.productName ?? '');
    },
  },
  { key: 'categoryName', title: '分类', width: 110 },
  { key: 'unitName', title: '单位', width: 70, align: 'center', format: (row) => String(row.unitName ?? '') },
  { key: 'qty', title: '库存数量', width: 100, align: 'right' },
  { key: 'minStock', title: '库存下限', width: 100, align: 'right', format: (row) => String(row.minStock ?? '') },
  { key: 'maxStock', title: '库存上限', width: 100, align: 'right', format: (row) => String(row.maxStock ?? '') },
  { key: 'warningType', title: '预警状态', width: 150, align: 'center', slot: 'warningType' },
]);

function onCategoryChange(v: number[] | null) {
  categoryId.value = v?.length ? (v[v.length - 1] as number) : undefined;
  setPage(1);
}
</script>

<template>
  <list-shell>
    <template #stat>
      <stat-strip :items="[{ label: '库存总数量', value: listData?.totals?.totalQty ?? '0.00' }]" />
    </template>
    <template #filter>
      <!-- SearchBar（原 FilterBar 更名）不承载页面控件：分类筛选组件外独立左侧自布局 -->
      <div class="flex flex-wrap items-center justify-between gap-[12px]">
        <category-cascader
          placeholder="按分类筛选"
          :value="categoryId != null ? [categoryId] : null"
          style="width: 220px"
          @update:value="onCategoryChange"
        />
        <search-bar
          v-model:value="keyword"
          placeholder="商品名称 / 编码"
          @update:value="() => setPage(1)"
        />
      </div>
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
      :pagination="{ mode: 'remote', total: listData?.total ?? 0 }"
    >
      <template #warningType="{ row }">
        <n-tag
          size="small"
          :bordered="false"
          :type="warningTagOf(row).type"
        >
          {{ warningTagOf(row).text }}
        </n-tag>
      </template>
    </pro-table>
  </list-shell>
</template>
