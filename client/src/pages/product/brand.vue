<script setup lang="ts">
defineOptions({ name: 'ProductBrand' });
import type { BrandDto } from '@butler/api-contracts';
import { useQuery } from '@tanstack/vue-query';
import { catalogApi } from '@/api/catalog';
import CatalogPage from '@/components/catalog-page.vue';
import type { AgTableColumn } from '@/components/ag-table';

const brandColumns: AgTableColumn<BrandDto>[] = [
  { field: 'name', headerName: '名称', width: 240 },
  {
    field: 'remark',
    headerName: '备注',
    flex: 1,
    minWidth: 120,
    tooltipField: 'remark',
    valueFormatter: (p) => p.value ?? '—',
  },
  { field: 'createdAt', headerName: '创建时间', width: 170 },
];

function useBrandList(keyword: Ref<string>) {
  return useQuery({
    queryKey: ['catalog', 'brand', keyword],
    queryFn: () => catalogApi.brandList({ keyword: keyword.value || undefined }),
  });
}
</script>

<template>
  <CatalogPage
    title="品牌"
    domain="brand"
    :use-list="useBrandList"
    :columns="brandColumns"
    :name-max-length="50"
    supports-remark
    :save="
      (v) =>
        v.id
          ? catalogApi.brandUpdate({ id: v.id, name: v.name, remark: v.remark })
          : catalogApi.brandCreate({ name: v.name, remark: v.remark })
    "
    :remove="(id) => catalogApi.brandDelete({ id })"
  />
</template>
