<script setup lang="ts">
defineOptions({ name: 'InventoryRecords' });
import ListShell from '@/components/shells/ListShell.vue';
import { NSelect } from 'naive-ui';
import { useQuery } from '@tanstack/vue-query';
import { INVENTORY_BIZ_TYPE_NAMES, type InventoryRecordDto } from '@butler/api-contracts';
import { inventoryApi } from '@/api/inventory';
import { DataTable, cellRendererFn, type DataTableColumn } from '@/components/ui/data-table';
import SearchInput from '@/components/ui/SearchInput.vue';
import { useDebounced } from '@/composables/use-debounced';
import { usePagination } from '@/composables/use-pagination';
const BIZ_TYPES = Object.entries(INVENTORY_BIZ_TYPE_NAMES).map(([value, label]) => ({ value, label }));

/** 出入库流水（3.4，只读）：全部库存变动明细，A1 可追溯 */
const bizType = ref<string | null>(null);
const keyword = ref('');
const debouncedKeyword = useDebounced(keyword);
const { page, pageSize, setPage, pagination } = usePagination();

const { data: listData, isFetching } = useQuery({
  queryKey: ['inventory', 'records', { page, pageSize, bizType, keyword: debouncedKeyword }],
  queryFn: () =>
    inventoryApi.recordList({
      page: page.value,
      pageSize: pageSize.value,
      bizType: bizType.value ?? undefined,
      keyword: debouncedKeyword.value || undefined,
    }),
  placeholderData: (prev) => prev,
});

const columns: DataTableColumn<InventoryRecordDto>[] = [
  { field: 'createdAt', headerName: '时间', width: 160 },
  { field: 'productCode', headerName: '商品编码', width: 90 },
  { field: 'productName', headerName: '商品名称', flex: 1, minWidth: 140, tooltipField: 'productName' },
  {
    field: 'changeQty',
    headerName: '变动数量',
    width: 90,
    cellRenderer: cellRendererFn<InventoryRecordDto, number>((p) =>
      h(
        'span',
        {
          style: {
            fontWeight: 600,
            color: p.value != null && p.value > 0 ? '#52c41a' : '#ff4d4f',
          },
        },
        p.value != null ? (p.value > 0 ? `+${p.value}` : String(p.value)) : '—',
      ),
    ),
  },
  { field: 'afterQty', headerName: '结存', width: 90 },
  { field: 'bizTypeName', headerName: '类型', width: 90 },
  {
    field: 'remark',
    headerName: '说明',
    width: 220,
    tooltipField: 'remark',
    valueFormatter: (p) => p.value ?? '—',
  },
  { field: 'operatorName', headerName: '操作人', width: 90, valueFormatter: (p) => p.value ?? '—' },
];

function onBizTypeChange(v: string | null) {
  bizType.value = v;
  setPage(1);
}
</script>

<template>
  <list-shell>
    <h4 class="text-xl font-semibold leading-[1.35] text-black/88">
      出入库流水
    </h4>
    <div style="margin-bottom: 12px; display: flex; gap: 8px; flex-wrap: wrap; align-items: center">
      <search-input
        v-model:value="keyword"
        :search-button="false"
        placeholder="商品名称 / 编码"
        style="width: 200px"
        @update:value="() => setPage(1)"
      />
      <n-select
        :value="bizType"
        placeholder="类型"
        style="width: 120px"
        clearable
        :options="BIZ_TYPES"
        @update:value="onBizTypeChange"
      />
    </div>
    <data-table
      row-key="id"
      persistence-key="inventory.records"
      :columns="columns"
      :row-data="listData?.list"
      :loading="isFetching"
      :pagination="pagination(listData?.total ?? 0)"
    />
  </list-shell>
</template>
