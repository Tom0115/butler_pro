<script setup lang="ts">
defineOptions({ name: 'ProductBrand' });
import { useQuery } from '@tanstack/vue-query';
import { catalogApi } from '@/api/catalog';
import CatalogPage from '@/components/shells/CatalogPage.vue';
import type { ProColumn } from '@/components/ui/pro-table';

// 状态列渲染在 CatalogPage 的 #status slot（slot: 'status' 声明）；名称弹性列吃余量
const brandColumns: ProColumn[] = [
  { key: 'name', title: '名称' },
  { key: 'status', title: '状态', width: 80, align: 'center', slot: 'status' },
  { key: 'remark', title: '备注', minWidth: 120, format: (row) => String(row.remark ?? '') },
  { key: 'createdAt', title: '创建时间', width: 170 },
];

function useBrandList(keyword: Ref<string>) {
  return useQuery({
    queryKey: ['catalog', 'brand', keyword],
    queryFn: () => catalogApi.brandList({ keyword: keyword.value || undefined }),
  });
}
</script>

<template>
  <catalog-page
    title="品牌"
    domain="brand"
    :use-list="useBrandList"
    :columns="brandColumns"
    :name-max-length="50"
    supports-remark
    supports-status
    :save="
      (v) =>
        v.id
          ? catalogApi.brandUpdate({
            id: v.id,
            name: v.name,
            remark: v.remark,
            status: v.status,
          })
          : catalogApi.brandCreate({ name: v.name, remark: v.remark })
    "
    :remove="(id) => catalogApi.brandDelete({ id })"
  />
</template>
