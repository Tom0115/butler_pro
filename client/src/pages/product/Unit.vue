<script setup lang="ts">
defineOptions({ name: 'ProductUnit' });
import { useQuery } from '@tanstack/vue-query';
import { catalogApi } from '@/api/catalog';
import CatalogPage from '@/components/shells/CatalogPage.vue';
import type { ProColumn } from '@/components/ui/pro-table';

// 状态列渲染在 CatalogPage 的 #status slot（slot: 'status' 声明）；名称弹性列吃余量
const unitColumns: ProColumn[] = [
  { key: 'name', title: '名称' },
  { key: 'status', title: '状态', width: 80, align: 'center', slot: 'status' },
  { key: 'createdAt', title: '创建时间', width: 170 },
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
    supports-status
    :save="
      (v) =>
        v.id
          ? catalogApi.unitUpdate({ id: v.id, name: v.name, status: v.status })
          : catalogApi.unitCreate({ name: v.name })
    "
    :remove="(id) => catalogApi.unitDelete({ id })"
  />
</template>
