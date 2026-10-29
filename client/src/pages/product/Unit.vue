<script setup lang="ts">
defineOptions({ name: 'ProductUnit' });
import { useQuery } from '@tanstack/vue-query';
import { masterDataApi } from '@/api/master-data';
import MasterDataPage from '@/components/shells/MasterDataPage.vue';
import type { ProColumn } from '@/components/ui/pro-table';

// 状态列渲染在 MasterDataPage 的 #status slot（slot: 'status' 声明）；名称弹性列吃余量
const unitColumns: ProColumn[] = [
  { key: 'name', title: '名称' },
  { key: 'status', title: '状态', width: 80, align: 'center', slot: 'status' },
  { key: 'createdAt', title: '创建时间', width: 170 },
];

function useUnitList(keyword: Ref<string>) {
  return useQuery({
    queryKey: ['master-data', 'unit', keyword],
    queryFn: () => masterDataApi.unitList({ keyword: keyword.value || undefined }),
  });
}
</script>

<template>
  <master-data-page
    title="单位"
    domain="unit"
    :use-list="useUnitList"
    :columns="unitColumns"
    :name-max-length="20"
    supports-status
    :save="
      (v) =>
        v.id
          ? // 乐观锁：回传列表拿到的 version，服务端 CAS 比对（陈旧 → PRODUCT_UNIT_VERSION_CONFLICT）
            masterDataApi.unitUpdate({
              id: v.id,
              name: v.name,
              status: v.status,
              version: v.version ?? 0,
            })
          : masterDataApi.unitCreate({ name: v.name })
    "
    :remove="(id, version) => masterDataApi.unitDelete({ id, version })"
  />
</template>
