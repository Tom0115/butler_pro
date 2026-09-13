<script setup lang="ts">
defineOptions({ name: 'ProductUnit' });
import type { UnitDto } from '@butler/api-contracts';
import { useQuery } from '@tanstack/vue-query';
import { catalogApi } from '@/api/catalog';
import CatalogPage from '@/components/catalog-page.vue';
import type { AgTableColumn } from '@/components/ag-table';

const unitColumns: AgTableColumn<UnitDto>[] = [
  { field: 'name', headerName: '名称', width: 240 },
  { field: 'sortOrder', headerName: '排序', width: 120 },
  { field: 'createdAt', headerName: '创建时间', width: 170 },
];

function useUnitList(keyword: Ref<string>) {
  return useQuery({
    queryKey: ['catalog', 'unit', keyword],
    queryFn: () => catalogApi.unitList({ keyword: keyword.value || undefined }),
  });
}
</script>

<template>
  <CatalogPage
    title="单位"
    domain="unit"
    :use-list="useUnitList"
    :columns="unitColumns"
    :name-max-length="20"
    :save="
      (v) =>
        v.id
          ? catalogApi.unitUpdate({ id: v.id, name: v.name })
          : catalogApi.unitCreate({ name: v.name })
    "
    :remove="(id) => catalogApi.unitDelete({ id })"
  />
</template>
