<script setup lang="ts">
import ListShell from '@/components/shells/ListShell.vue';

defineOptions({ name: 'CustomerList' });
import { NButton, NDropdown, NSelect } from 'naive-ui';
import type { DropdownOption } from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import type { CustomerDto, CustomerListRowDto } from '@butler/api-contracts';
import { partnerApi } from '@/api/partner';
import { DataTable, cellRendererFn, useAgGridApi } from '@/components/ui/data-table';
import type { DataTableColumn, DataTableGridOptions } from '@/components/ui/data-table';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import SearchInput from '@/components/ui/SearchInput.vue';
import { usePermission } from '@/composables/use-permission';
import { usePagination } from '@/composables/use-pagination';
import { dialog, toastInfo, toastSuccess, toastWarning } from '@/api/toast';
import { money } from '@/utils/format';
import CustomerDetailDrawer from './CustomerDetailDrawer.vue';

/**
 * 客户管理（REQUIREMENTS 3.1/5.7，2026-09-15 按商品列表同款布局重写）：
 * 筛选（搜索 + 欠款 select）+ 批量删除 + 操作列（查看详情/收款/对账/更多：修改、删除）；
 * 新增/编辑跳 PartnerForm 页面表单；名称唯一由后端拦截，余额按流水实时推导。
 */
const router = useRouter();
const queryClient = useQueryClient();
const { has } = usePermission();
const canManage = has('product.manage');

// ---------------- 列表状态（搜索为"草稿 + 应用"两态，回车才生效） ----------------
const keywordsDraft = ref('');
const keywords = ref('');
const { page, pageSize, setPage, pagination } = usePagination();

// 欠款筛选：全部客户 / 零欠款客户（余额 ≤ 0，含预收多收）/ 有欠款客户（余额 > 0）
const ALL_DEBT = 'all';
const debtFilter = ref<typeof ALL_DEBT | 'zero' | 'owe'>(ALL_DEBT);
const debtOptions: Array<{ label: string; value: typeof ALL_DEBT | 'zero' | 'owe' }> = [
  { label: '全部客户', value: ALL_DEBT },
  { label: '零欠款客户', value: 'zero' },
  { label: '有欠款客户', value: 'owe' },
];
function onFilterChange() {
  setPage(1);
}
/** 顶部搜索：回车应用草稿 */
function applySearch() {
  keywords.value = keywordsDraft.value.trim();
  setPage(1);
}

const listQuery = useQuery({
  queryKey: ['partner', 'customer', 'list', { page, pageSize, keyword: keywords, debtFilter }],
  queryFn: () =>
    partnerApi.customerList({
      page: page.value,
      pageSize: pageSize.value,
      keyword: keywords.value || undefined,
      debtFilter: debtFilter.value === ALL_DEBT ? undefined : debtFilter.value,
    }),
  placeholderData: (prev) => prev,
});
const { data: listData, isFetching, refetch } = listQuery;

// ---------------- 新增 / 编辑：跳独立页面表单 ----------------
function openCreate() {
  void router.push('/customer/create');
}
function openEdit(row: CustomerDto) {
  void router.push(`/customer/edit/${row.id}`);
}

// ---------------- 详情抽屉：行双击或操作列"查看详情"打开 ----------------
const detailRow = ref<CustomerDto | null>(null);
function openDetail(row: CustomerDto) {
  detailRow.value = row;
}

// 收款 / 对账：占位（M5+ 资金/对账模块落地后接入），先不给跳转
function receivePaymentPlaceholder() {
  toastInfo('收款功能建设中，敬请期待');
}
function statementPlaceholder() {
  toastInfo('对账功能建设中，敬请期待');
}

const { mutateAsync: deleteMutate } = useMutation({
  mutationFn: (id: number) => partnerApi.customerDelete({ id }),
  onSuccess: () => {
    toastSuccess('删除成功');
    void queryClient.invalidateQueries({ queryKey: ['partner', 'customer'] });
  },
});
/** 操作列"删除"确认（下拉内放不下 Popconfirm，与批量删除同用 dialog） */
function confirmDelete(row: CustomerDto) {
  dialog.warning({
    title: '删除客户',
    content: `删除后不可恢复，确定删除「${row.name}」？`,
    positiveText: '删除',
    negativeText: '取消',
    onPositiveClick: () => deleteMutate(row.id),
  });
}

// ---------------- 批量操作（多选行 → 删除，仅此一项） ----------------
const apiRef = useAgGridApi<CustomerListRowDto>();
const gridHandle = { apiRef };
const selectedCount = ref(0);

const tableGridOptions: DataTableGridOptions<CustomerListRowDto> = {
  rowSelection: {
    mode: 'multiRow',
    checkboxes: true,
    headerCheckbox: true,
    enableClickSelection: false,
  },
  onSelectionChanged: (e) => {
    selectedCount.value = e.api.getSelectedRows().length;
  },
  // 行双击打开详情抽屉（勾选框列与操作列不触发）
  onCellDoubleClicked: (e) => {
    if (!e.colDef.field || e.colDef.colId === 'actions') return;
    if (e.data) detailRow.value = e.data;
  },
};

const BATCH_ACTIONS: DropdownOption[] = [{ label: '删除', key: 'delete' }];

function selectedIds(): number[] {
  return (apiRef.value?.getSelectedRows() ?? []).map((r) => r.id);
}

function afterBatch() {
  apiRef.value?.deselectAll();
  selectedCount.value = 0;
  void queryClient.invalidateQueries({ queryKey: ['partner', 'customer'] });
}

// 批量删除：被销售单/收款记录引用的客户由服务端跳过并回报
const { mutate: batchDeleteMutate, isPending: batching } = useMutation({
  mutationFn: (ids: number[]) => partnerApi.customerBatchDelete({ ids }),
  onSuccess: (r) => {
    if (r.deleted) toastSuccess(`已删除 ${r.deleted} 个客户`);
    if (r.skipped.length) {
      const names = r.skipped
        .slice(0, 3)
        .map((s) => s.name)
        .join('、');
      const more = r.skipped.length > 3 ? ` 等 ${r.skipped.length} 个客户` : '';
      toastWarning(`${names}${more}${r.skipped[0]?.reason ?? ''}，未删除`);
    }
    afterBatch();
  },
});

function confirmBatchDelete(ids: number[]) {
  dialog.warning({
    title: '批量删除客户',
    content: `确定删除已选的 ${ids.length} 个客户？已有销售单或收款记录的客户会被跳过。`,
    positiveText: '删除',
    negativeText: '取消',
    onPositiveClick: () => batchDeleteMutate(ids),
  });
}

function onBatchAction(key: string | number) {
  const ids = selectedIds();
  if (!ids.length) {
    toastWarning('请先勾选客户');
    return;
  }
  if (key === 'delete') confirmBatchDelete(ids);
}

// ---------------- 操作列：查看详情 / 收款 / 对账 / 更多（修改、删除） ----------------
const moreActions: DropdownOption[] = [
  { label: '修改', key: 'edit' },
  { label: '删除', key: 'delete' },
];
function onMoreAction(row: CustomerDto, key: string | number) {
  if (key === 'edit') openEdit(row);
  if (key === 'delete') confirmDelete(row);
}

const columns = computed<DataTableColumn<CustomerListRowDto>[]>(() => [
  { field: 'name', headerName: '客户名称', width: 200, tooltipField: 'name' },
  {
    field: 'contact',
    headerName: '联系人',
    width: 100,
    valueFormatter: (p: { value?: string | null }) => p.value ?? '—',
  },
  {
    field: 'phone',
    headerName: '联系电话',
    width: 130,
    valueFormatter: (p: { value?: string | null }) => p.value ?? '—',
  },
  {
    field: 'email',
    headerName: '邮箱',
    width: 170,
    valueFormatter: (p: { value?: string | null }) => p.value ?? '—',
  },
  {
    field: 'balance',
    headerName: '客户欠款',
    width: 110,
    valueFormatter: (p) => money(p.value),
  },
  {
    field: 'remark',
    headerName: '备注',
    flex: 1,
    minWidth: 120,
    tooltipField: 'remark',
    valueFormatter: (p) => p.value ?? '—',
  },
  ...(canManage
    ? ([
        {
          colId: 'actions',
          headerName: '操作',
          width: 280,
          pinned: 'right' as const,
          cellRenderer: cellRendererFn<CustomerListRowDto, unknown>((p) => {
            const row = p.data;
            if (!row) return null;
            return h(
              'span',
              { style: { display: 'inline-flex', gap: '12px', alignItems: 'center' } },
              [
                h(
                  NButton,
                  {
                    text: true,
                    type: 'primary',
                    size: 'small',
                    onClick: () => openDetail(row),
                  },
                  () => '查看',
                ),
                h(
                  NButton,
                  {
                    text: true,
                    type: 'primary',
                    size: 'small',
                    onClick: () => receivePaymentPlaceholder(),
                  },
                  () => '收款',
                ),
                h(
                  NButton,
                  {
                    text: true,
                    type: 'primary',
                    size: 'small',
                    onClick: () => statementPlaceholder(),
                  },
                  () => '对账',
                ),
                h(
                  NDropdown,
                  {
                    trigger: 'click',
                    options: moreActions,
                    onSelect: (key: string | number) => onMoreAction(row, key),
                  },
                  () =>
                    h(
                      NButton,
                      { text: true, type: 'primary', size: 'small' },
                      () => '更多',
                    ),
                ),
              ],
            );
          }),
        },
      ] as DataTableColumn<CustomerListRowDto>[])
    : []),
]);
</script>

<template>
  <list-shell>
    <template #filter>
      <div class="flex flex-wrap items-center gap-[12px]">
        <search-input
          v-model:value="keywordsDraft"
          search-button
          placeholder="名称 / 联系人 / 电话"
          style="width: 300px"
          @keyup.enter="applySearch"
          @search="applySearch"
        />
        <div class="flex items-center gap-[8px]">
          <span class="whitespace-nowrap text-black/65">欠款</span>
          <n-select
            v-model:value="debtFilter"
            :options="debtOptions"
            style="width: 160px"
            @update:value="onFilterChange"
          />
        </div>
      </div>
    </template>
    <template #toolbar>
      <template v-if="canManage">
        <n-button type="primary" @click="openCreate">
          <template #icon>
            <ui-icon name="plus" :size="14" />
          </template>
          新增客户
        </n-button>
        <n-dropdown
          trigger="hover"
          :options="BATCH_ACTIONS"
          :disabled="!selectedCount"
          @select="onBatchAction"
        >
          <n-button icon-placement="right" :disabled="!selectedCount" :loading="batching">
            <template #icon>
              <ui-icon name="chevron-down" />
            </template>
            批量操作{{ selectedCount ? `（${selectedCount}）` : '' }}
          </n-button>
        </n-dropdown>
      </template>
    </template>
    <template #toolbar-right>
      <n-button @click="() => refetch()">
        <template #icon>
          <ui-icon name="refresh" :size="14" />
        </template>
      </n-button>
    </template>

    <data-table
      row-key="id"
      persistence-key="customer.list"
      :api-ref="gridHandle.apiRef"
      :grid-options="tableGridOptions"
      :columns="columns"
      :row-data="listData?.list"
      :loading="isFetching"
      :pagination="pagination(listData?.total ?? 0)"
    />

    <customer-detail-drawer
      :detail-row="detailRow"
      @close="detailRow = null"
      @edit="openEdit"
    />
  </list-shell>
</template>
