<script setup lang="ts">
import ListShell from '@/components/shells/ListShell.vue';
import { NButton, NPopconfirm } from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import type { SupplierDto } from '@butler/api-contracts';
import { partnerApi } from '@/api/partner';
import { DataTable, cellRendererFn, type DataTableColumn } from '@/components/ui/data-table';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import SearchInput from '@/components/ui/SearchInput.vue';
import { usePermission } from '@/composables/use-permission';
import { useDebounced } from '@/composables/use-debounced';
import { usePagination } from '@/composables/use-pagination';
import { toastSuccess } from '@/api/toast';
import { money } from '@/utils/format';
defineOptions({ name: 'PartnerPage' });

/**
 * 供应商管理列表页（REQUIREMENTS 3.1/5.7；2026-09-15 起仅服务供应商——客户列表已按商品
 * 列表模式独立为 Customer.vue）：列表 + 搜索 + 分页 + 删除，新增/编辑跳 PartnerForm 页面表单。
 * 名称唯一由后端拦截；期初应付随建档录入，余额按流水实时推导。
 */
const router = useRouter();
const queryClient = useQueryClient();
const { has } = usePermission();
const canManage = has('product.manage');

const keyword = ref('');
const debouncedKeyword = useDebounced(keyword);
const { page, pageSize, setPage, pagination } = usePagination();

const listQuery = useQuery({
  queryKey: ['partner', 'supplier', 'list', { page, pageSize, keyword: debouncedKeyword }],
  queryFn: () =>
    partnerApi.supplierList({
      page: page.value,
      pageSize: pageSize.value,
      keyword: debouncedKeyword.value || undefined,
    }),
  placeholderData: (prev) => prev,
});
const { data: listData, isFetching, refetch } = listQuery;

function openCreate() {
  void router.push('/purchase/supplier/create');
}
function openEdit(id: number) {
  void router.push(`/purchase/supplier/edit/${id}`);
}

const { mutate: deleteMutate } = useMutation({
  mutationFn: (id: number) => partnerApi.supplierDelete({ id }),
  onSuccess: () => {
    toastSuccess('删除成功');
    void queryClient.invalidateQueries({ queryKey: ['partner', 'supplier'] });
  },
});

const columns = computed<DataTableColumn<SupplierDto>[]>(() => [
  { field: 'name', headerName: '名称', width: 200, tooltipField: 'name' },
  { field: 'contact', headerName: '联系人', width: 100, valueFormatter: (p: { value?: string | null }) => p.value ?? '—' },
  { field: 'phone', headerName: '电话', width: 130, valueFormatter: (p: { value?: string | null }) => p.value ?? '—' },
  { field: 'address', headerName: '地址', flex: 1, minWidth: 140, tooltipField: 'address', valueFormatter: (p: { value?: string | null }) => p.value ?? '—' },
  { field: 'openingBalance', headerName: '初始欠款', width: 120, valueFormatter: (p) => money(p.value) },
  {
    field: 'remark',
    headerName: '备注',
    flex: 1,
    minWidth: 120,
    tooltipField: 'remark',
    valueFormatter: (p) => p.value ?? '—',
  },
  { field: 'createdAt', headerName: '创建时间', width: 170 },
  ...(canManage
    ? ([
        {
          colId: 'actions',
          headerName: '操作',
          width: 130,
          pinned: 'right' as const,
          cellRenderer: cellRendererFn<SupplierDto, unknown>((p) => {
            const row = p.data;
            if (!row) return null;
            return h('span', { style: { display: 'inline-flex', gap: '4px' } }, [
              h(
                NButton,
                { text: true, type: 'primary', size: 'small', onClick: () => openEdit(row.id) },
                () => '编辑',
              ),
              h(
                NPopconfirm,
                { onPositiveClick: () => deleteMutate(row.id) },
                {
                  default: () => '删除后不可恢复，确认删除该供应商？',
                  trigger: () => h(NButton, { text: true, type: 'error', size: 'small' }, () => '删除'),
                },
              ),
            ]);
          }),
        },
      ] as DataTableColumn<SupplierDto>[])
    : []),
]);
</script>

<template>
  <list-shell>
    <div style="margin-bottom: 16px; display: flex; gap: 8px">
      <search-input
        :search-button="false"
        v-model:value="keyword"
        placeholder="名称 / 联系人 / 电话"
        style="width: 240px"
        @update:value="() => setPage(1)"
      />
      <n-button @click="() => refetch()">
        <template #icon>
          <ui-icon
            name="refresh"
            :size="14"
          />
        </template>
      </n-button>
      <n-button
        v-if="canManage"
        type="primary"
        @click="openCreate"
      >
        <template #icon>
          <ui-icon
            name="plus"
            :size="14"
          />
        </template>
        新增供应商
      </n-button>
    </div>

    <data-table
      row-key="id"
      persistence-key="product.supplier"
      :columns="columns"
      :row-data="listData?.list"
      :loading="isFetching"
      :pagination="pagination(listData?.total ?? 0)"
    />
  </list-shell>
</template>
