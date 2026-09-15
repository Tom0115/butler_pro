<script setup lang="ts">
defineOptions({ name: 'InventoryStock' });
import ListShell from '@/components/page/ListShell.vue';
import FilterBar from '@/components/page/FilterBar.vue';
import StatStrip from '@/components/page/StatStrip.vue';
import { NTag } from 'naive-ui';
import { useQuery } from '@tanstack/vue-query';
import type { StockItemDto } from '@butler/api-contracts';
import { inventoryApi } from '@/api/inventory';
import { DataTable, cellRendererFn, type DataTableColumn } from '@/components/ui/data-table';
import CategoryCascader from '@/components/domain/CategoryCascader.vue';
import { useDebounced } from '@/composables/use-debounced';
import { usePagination } from '@/composables/use-pagination';

/**
 * 实时库存（3.4）：库存是单据的副产品，本页只读展示——
 * 按分类筛选，列：商品、库存数量、库存下限、预警状态（低红高黄）。
 */

const WARNING_TAG: Record<'low' | 'high', { type: 'error' | 'warning'; text: string }> = {
  low: { type: 'error', text: '低于下限，该进货' },
  high: { type: 'warning', text: '高于上限，积压' },
};

const categoryId = ref<number | undefined>();
const keyword = ref('');
const debouncedKeyword = useDebounced(keyword);
const { page, pageSize, setPage, pagination } = usePagination();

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

const columns = computed<DataTableColumn<StockItemDto>[]>(() => [
  { field: 'productCode', headerName: '商品编码', width: 100 },
  {
    field: 'productName',
    headerName: '商品名称',
    flex: 1,
    minWidth: 160,
    tooltipField: 'productName',
    valueFormatter: (p) => (p.data?.spec ? `${p.value}（${p.data.spec}）` : p.value),
  },
  { field: 'categoryName', headerName: '分类', width: 110 },
  { field: 'unitName', headerName: '单位', width: 70, valueFormatter: (p) => p.value ?? '—' },
  { field: 'qty', headerName: '库存数量', width: 100 },
  { field: 'minStock', headerName: '库存下限', width: 100, valueFormatter: (p) => p.value ?? '—' },
  { field: 'maxStock', headerName: '库存上限', width: 100, valueFormatter: (p) => p.value ?? '—' },
  {
    field: 'warningType',
    headerName: '预警状态',
    width: 150,
    cellRenderer: cellRendererFn<StockItemDto, StockItemDto['warningType']>((p) => {
      const v = p.value;
      if (!v) return h(NTag, {}, () => '正常');
      return h(NTag, { type: WARNING_TAG[v].type }, () => WARNING_TAG[v].text);
    }),
  },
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
      <filter-bar
        v-model:value="keyword"
        placeholder="商品名称 / 编码"
        @update:value="() => setPage(1)"
      >
        <category-cascader
          placeholder="按分类筛选"
          :value="categoryId != null ? [categoryId] : null"
          style="width: 220px"
          @update:value="onCategoryChange"
        />
      </filter-bar>
    </template>
    <data-table
      row-key="productId"
      persistence-key="inventory.stock"
      :columns="columns"
      :row-data="listData?.list"
      :loading="isFetching"
      :pagination="pagination(listData?.total ?? 0)"
    />
  </list-shell>
</template>
