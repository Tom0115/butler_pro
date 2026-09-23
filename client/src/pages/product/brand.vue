<script setup lang="ts">
defineOptions({ name: 'ProductBrand' });
import { NTag } from 'naive-ui';
import {
  BRAND_STATUS,
  BRAND_STATUS_NAMES,
  type BrandDto,
  type BrandStatus,
} from '@butler/api-contracts';
import { useQuery } from '@tanstack/vue-query';
import { catalogApi } from '@/api/catalog';
import CatalogPage from '@/components/shells/CatalogPage.vue';
import { cellRendererFn, type DataTableColumn } from '@/components/ui/data-table';
import { DISABLED_TAG_COLOR } from './list/product-columns';

const brandColumns: DataTableColumn<BrandDto>[] = [
  { field: 'sortOrder', headerName: '排序', width: 70 },
  { field: 'name', headerName: '名称', flex: 1 },
  {
    field: 'status',
    headerName: '状态',
    width: 80,
    cellRenderer: cellRendererFn<BrandDto, BrandStatus>((p) =>
      h(
        NTag,
        p.value === BRAND_STATUS.ENABLED
          ? { type: 'success', size: 'small', bordered: false }
          : { size: 'small', bordered: false, color: DISABLED_TAG_COLOR },
        () => (p.value != null ? BRAND_STATUS_NAMES[p.value] : ''),
      ),
    ),
  },
  {
    field: 'remark',
    headerName: '备注',
    flex: 1,
    minWidth: 120,
    tooltipField: 'remark',
    valueFormatter: (p) => p.value ?? '—',
  },
  { field: 'createdAt', headerName: '创建时间', flex: 1 },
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
    supports-sort
    :save="
      (v) =>
        v.id
          ? catalogApi.brandUpdate({
              id: v.id,
              name: v.name,
              remark: v.remark,
              sortOrder: v.sortOrder ?? undefined,
              status: v.status,
            })
          : catalogApi.brandCreate({ name: v.name, remark: v.remark, sortOrder: v.sortOrder ?? undefined })
    "
    :remove="(id) => catalogApi.brandDelete({ id })"
  />
</template>
