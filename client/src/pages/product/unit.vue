<script setup lang="ts">
defineOptions({ name: 'ProductUnit' });
import type { UnitDto } from '@butler/api-contracts';
import { useQuery } from '@tanstack/vue-query';
import { catalogApi } from '@/api/catalog';
import CatalogPage from '@/components/shells/CatalogPage.vue';
import type { DataTableColumn } from '@/components/ui/data-table';

const unitColumns: DataTableColumn<UnitDto>[] = [
  { field: 'name', headerName: '名称', flex: 1 },
  { field: 'sortOrder', headerName: '排序', flex: 1 },
  { field: 'createdAt', headerName: '创建时间', flex: 1 },
];

function useUnitList(keyword: Ref<string>) {
  return useQuery({
    queryKey: ['catalog', 'unit', keyword],
    queryFn: () => catalogApi.unitList({ keyword: keyword.value || undefined }),
  });
}
</script>

<template>
  <catalog-page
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
