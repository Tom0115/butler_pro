<script setup lang="ts">
defineOptions({ name: 'ProductBrand' });
import { useQuery } from '@tanstack/vue-query';
import { masterDataApi } from '@/api/master-data';
import MasterDataPage from '@/components/shells/MasterDataPage.vue';
import type { ProColumn } from '@/components/ui/pro-table';

// 状态列渲染在 MasterDataPage 的 #status slot（slot: 'status' 声明）；名称弹性列吃余量
const brandColumns: ProColumn[] = [
  { key: 'name', title: '名称' },
  { key: 'status', title: '状态', width: 80, align: 'center', slot: 'status' },
  { key: 'remark', title: '备注', minWidth: 120, format: (row) => String(row.remark ?? '') },
  { key: 'createdAt', title: '创建时间', width: 170 },
];

function useBrandList(keyword: Ref<string>, page: Ref<number>, pageSize: Ref<number>) {
  return useQuery({
    queryKey: ['master-data', 'brand', keyword, page, pageSize],
    queryFn: () =>
      masterDataApi.brandList({
        keyword: keyword.value || undefined,
        page: page.value,
        pageSize: pageSize.value,
      }),
  });
}
</script>

<template>
  <master-data-page
    title="品牌"
    domain="brand"
    :use-list="useBrandList"
    :columns="brandColumns"
    :name-max-length="50"
    supports-remark
    supports-status
    server-pagination
    :save="
      (v) =>
        v.id
          ? masterDataApi.brandUpdate({
            id: v.id,
            name: v.name,
            remark: v.remark,
            status: v.status,
            version: v.version ?? 0,
          })
          : masterDataApi.brandCreate({ name: v.name, remark: v.remark })
    "
    :remove="(id, version) => masterDataApi.brandDelete({ id, version })"
  />
</template>
