<script setup lang="ts">
import ListShell from '@/components/page/ListShell.vue';
import { NButton, NPopconfirm } from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import type { CustomerDto, SupplierDto } from '@butler/api-contracts';
import { partnerApi } from '@/api/partner';
import { AgTable, cellRendererFn, type AgTableColumn } from '@/components/ui/ag-table';
import AppIcon from '@/components/ui/AppIcon.vue';
import SearchInput from '@/components/ui/SearchInput.vue';
import { usePermission } from '@/composables/use-permission';
import { useDebounced } from '@/composables/use-debounced';
import { usePagination } from '@/composables/use-pagination';
import { toastSuccess } from '@/api/toast';
import { money } from '@/utils/format';
defineOptions({ name: 'PartnerPage' });

type PartnerRow = SupplierDto | CustomerDto;

/**
 * 供应商/客户管理共享列表页（3.1/5.7，kind 分支模式同 fund/balance-page）：
 * 列表 + 搜索 + 分页 + 删除；新增/编辑跳 PartnerForm 页面表单（2026-09-15 由弹窗改页，与商品表单同模式）。
 * 名称唯一由后端拦截；期初应收/应付随建档录入，余额页按流水实时推导。
 */
const props = defineProps<{ kind: 'supplier' | 'customer' }>();

const isSupplier = computed(() => props.kind === 'supplier');
const entityLabel = computed(() => (isSupplier.value ? '供应商' : '客户'));
const balanceLabel = computed(() => (isSupplier.value ? '期初应付' : '期初应收'));
const formBasePath = computed(() => (isSupplier.value ? '/purchase/supplier' : '/customer'));

const router = useRouter();
const queryClient = useQueryClient();
const { has } = usePermission();
const canManage = has('product.manage');

const keyword = ref('');
const debouncedKeyword = useDebounced(keyword);
const { page, pageSize, setPage, pagination } = usePagination();

const listQuery = useQuery({
  queryKey: ['partner', computed(() => props.kind), 'list', { page, pageSize, keyword: debouncedKeyword }],
  queryFn: () =>
    isSupplier.value
      ? partnerApi.supplierList({ page: page.value, pageSize: pageSize.value, keyword: debouncedKeyword.value || undefined })
      : partnerApi.customerList({ page: page.value, pageSize: pageSize.value, keyword: debouncedKeyword.value || undefined }),
  placeholderData: (prev) => prev,
});
const { data: listData, isFetching, refetch } = listQuery;

const { mutate: deleteMutate } = useMutation({
  mutationFn: (id: number) =>
    isSupplier.value ? partnerApi.supplierDelete({ id }) : partnerApi.customerDelete({ id }),
  onSuccess: () => {
    toastSuccess('删除成功');
    void queryClient.invalidateQueries({ queryKey: ['partner', props.kind] });
  },
});

function openCreate() {
  void router.push(`${formBasePath.value}/create`);
}
function openEdit(id: number) {
  void router.push(`${formBasePath.value}/edit/${id}`);
}

const columns = computed<AgTableColumn<PartnerRow>[]>(() => [
  { field: 'name', headerName: '名称', width: isSupplier.value ? 200 : 220, tooltipField: 'name' },
  ...(isSupplier.value
    ? ([
        { field: 'contact', headerName: '联系人', width: 100, valueFormatter: (p: { value?: string | null }) => p.value ?? '—' },
        { field: 'phone', headerName: '电话', width: 130, valueFormatter: (p: { value?: string | null }) => p.value ?? '—' },
        { field: 'address', headerName: '地址', flex: 1, minWidth: 140, tooltipField: 'address', valueFormatter: (p: { value?: string | null }) => p.value ?? '—' },
      ] as AgTableColumn<PartnerRow>[])
    : ([
        { field: 'phone', headerName: '电话', width: 140, valueFormatter: (p: { value?: string | null }) => p.value ?? '—' },
      ] as AgTableColumn<PartnerRow>[])),
  { field: 'openingBalance', headerName: balanceLabel.value, width: 120, valueFormatter: (p) => money(p.value) },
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
          cellRenderer: cellRendererFn<PartnerRow, unknown>((p) => {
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
                  default: () => `删除后不可恢复，确认删除该${entityLabel.value}？`,
                  trigger: () => h(NButton, { text: true, type: 'error', size: 'small' }, () => '删除'),
                },
              ),
            ]);
          }),
        },
      ] as AgTableColumn<PartnerRow>[])
    : []),
]);
</script>

<template>
  <list-shell>
    <div style="margin-bottom: 16px; display: flex; gap: 8px">
      <search-input
        v-model:value="keyword"
        placeholder="名称 / 联系人 / 电话"
        style="width: 240px"
        @update:value="() => setPage(1)"
      />
      <n-button @click="() => refetch()">
        <template #icon>
          <app-icon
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
          <app-icon
            name="plus"
            :size="14"
          />
        </template>
        新增{{ entityLabel }}
      </n-button>
    </div>

    <ag-table
      row-key="id"
      :persistence-key="`product.${kind}`"
      :columns="columns"
      :row-data="listData?.list"
      :loading="isFetching"
      :pagination="pagination(listData?.total ?? 0)"
    />
  </list-shell>
</template>
