<script setup lang="ts">
defineOptions({ name: 'ProductUnit' });
import { useQuery } from '@tanstack/vue-query';
import {
  UNIT_NAME_MAX,
  UNIT_STATUS,
  type BatchDeleteResult,
  type BrandStatus,
  type UnitStatus,
} from '@butler/api-contracts';
import { dictionariesApi } from '@/api/dictionaries';
import DictionaryPage from '@/components/shells/DictionaryPage.vue';
import type { ProColumn } from '@/components/ui/pro-table';

// 状态列渲染在 DictionaryPage 的 #status slot；名称弹性列吃余量，其余定宽（列宽持久化键 dictionaries.单位）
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
    queryKey: ['dictionaries', 'unit', 'list', keyword, hideDisabled, page, pageSize],
    queryFn: () =>
      dictionariesApi.unitList({
        keyword: keyword.value || undefined,
        status: hideDisabled.value ? UNIT_STATUS.ENABLED : undefined,
        page: page.value,
        pageSize: pageSize.value,
      }),
    placeholderData: (prev) => prev,
  });
}

// 批量操作：外壳按域无关状态值回调（BrandStatus | UnitStatus 同形），这里收窄到单位域。
// opts 里带失败呈现器（冲突要由外壳弹两条出路，不能只 toast 一句「请刷新」）
type WriteOpts = { presentFailure?: (err: unknown) => boolean };
function batchStatus(ids: string[], status: BrandStatus | UnitStatus, opts?: WriteOpts) {
  return dictionariesApi.unitBatchStatus({ ids, status: status as UnitStatus }, opts);
}
function batchDelete(ids: string[], opts?: WriteOpts): Promise<BatchDeleteResult> {
  return dictionariesApi.unitBatchDelete({ ids }, opts);
}
// 删除：壳层的 remove 是域无关签名（version 可选），而列表行必带 version——缺版本属于调用方没按行传，
// 不能拿缺省值去撞契约（会删错行），直接拒绝
function removeUnit(id: string, version?: number, opts?: WriteOpts): Promise<unknown> {
  if (version === undefined) return Promise.reject(new Error('缺少版本号，已阻止删除'));
  return dictionariesApi.unitDelete({ id, version }, opts);
}
// 保存：编辑走差量（name 必带、status 只在确实要改时带上），新建只发 name
function saveUnit(
  v: { id: string; name: string; remark?: string | null; status?: UnitStatus; version?: number },
  opts?: WriteOpts,
) {
  if (!v.id) return dictionariesApi.unitCreate({ name: v.name }, opts);
  return dictionariesApi.unitUpdate(
    {
      id: v.id,
      name: v.name,
      version: v.version ?? 0,
      ...(v.status !== undefined ? { status: v.status } : {}),
    },
    opts,
  );
}
// 冲突「重新加载」按 id 实取：列表行被筛选/分页挡在外面时也能拿回来
function loadUnit(id: string) {
  return dictionariesApi.unitDetail({ id });
}
</script>

<template>
  <dictionary-page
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
    :save="saveUnit"
    :load-one="loadUnit"
    :remove="removeUnit"
  />
</template>
