<script setup lang="ts">
defineOptions({ name: 'ProductUnit' });
import { NTag } from 'naive-ui';
import {
  UNIT_STATUS,
  UNIT_STATUS_NAMES,
  type UnitDto,
  type UnitStatus,
} from '@butler/api-contracts';
import { useQuery } from '@tanstack/vue-query';
import { catalogApi } from '@/api/catalog';
import CatalogPage from '@/components/shells/CatalogPage.vue';
import { cellRendererFn, type DataTableColumn } from '@/components/ui/data-table';
import { DISABLED_TAG_COLOR } from './list/product-columns';

const unitColumns: DataTableColumn<UnitDto>[] = [
  { field: 'sortOrder', headerName: '排序', width: 70 },
  { field: 'name', headerName: '名称', flex: 1 },
  {
    field: 'status',
    headerName: '状态',
    width: 80,
    cellRenderer: cellRendererFn<UnitDto, UnitStatus>((p) =>
      h(
        NTag,
        p.value === UNIT_STATUS.ENABLED
          ? { type: 'success', size: 'small', bordered: false }
          : { size: 'small', bordered: false, color: DISABLED_TAG_COLOR },
        () => (p.value != null ? UNIT_STATUS_NAMES[p.value] : ''),
      ),
    ),
  },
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
