<script setup lang="ts">
defineOptions({ name: 'ProductUnit' });
import { useQuery } from '@tanstack/vue-query';
import {
  UNIT_NAME_MAX,
  UNIT_STATUS,
  type ArchiveBatchDeleteResult,
  type BrandStatus,
  type UnitStatus,
} from '@butler/api-contracts';
import { masterDataApi } from '@/api/master-data';
import MasterDataPage from '@/components/shells/MasterDataPage.vue';
import type { ProColumn } from '@/components/ui/pro-table';

// 状态列渲染在 MasterDataPage 的 #status slot；名称弹性列吃余量，其余定宽（列宽持久化键 master-data.单位）
const unitColumns: ProColumn[] = [
  { key: 'name', title: '名称' },
  { key: 'status', title: '状态', width: 80, align: 'center', slot: 'status' },
  { key: 'createdAt', title: '创建时间', width: 170 },
];

// 服务端分页 + 状态筛选（2026-10-29 与品牌对齐）：hideDisabled=true → status=enabled，
// 缺省（取消勾选）= 不过滤。placeholderData 保留上一页，翻页/切筛选不整表闪空
function useUnitList(
  keyword: Ref<string>,
  page: Ref<number>,
  pageSize: Ref<number>,
  hideDisabled: Ref<boolean>,
) {
  return useQuery({
    queryKey: ['master-data', 'unit', 'list', keyword, hideDisabled, page, pageSize],
    queryFn: () =>
      masterDataApi.unitList({
        keyword: keyword.value || undefined,
        status: hideDisabled.value ? UNIT_STATUS.ENABLED : undefined,
        page: page.value,
        pageSize: pageSize.value,
      }),
    placeholderData: (prev) => prev,
  });
}

// 批量操作：外壳按域无关状态值回调（BrandStatus | UnitStatus 同形），这里收窄到单位域
function batchStatus(ids: number[], status: BrandStatus | UnitStatus) {
  return masterDataApi.unitBatchStatus({ ids, status: status as UnitStatus });
}
function batchDelete(ids: number[]): Promise<ArchiveBatchDeleteResult> {
  return masterDataApi.unitBatchDelete({ ids });
}
// 删除：壳层的 remove 是域无关签名（version 可选），而列表行必带 version——缺版本属于调用方没按行传，
// 不能拿缺省值去撞契约（会删错行），直接拒绝
function removeUnit(id: number, version?: number): Promise<unknown> {
  if (version === undefined) return Promise.reject(new Error('缺少版本号，已阻止删除'));
  return masterDataApi.unitDelete({ id, version });
}
</script>

<template>
  <master-data-page
    title="单位"
    domain="unit"
    :use-list="useUnitList"
    :columns="unitColumns"
    :name-max-length="UNIT_NAME_MAX"
    supports-status
    server-pagination
    status-filter
    :batch-status="batchStatus"
    :batch-delete="batchDelete"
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
    :remove="removeUnit"
  />
</template>
