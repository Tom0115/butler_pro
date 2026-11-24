<script setup lang="ts">
import ListShell from '@/components/shells/ListShell.vue';

defineOptions({ name: 'CustomerList' });
import { NButton, NTag } from 'naive-ui';
import type { DropdownOption } from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import {
  BATCH_SKIP_REASON,
  CUSTOMER_STATUS,
  CUSTOMER_STATUS_NAMES,
  type CustomerDto,
  type CustomerStatus,
} from '@butler/api-contracts';
import { customerApi } from '@/api/customer';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn } from '@/components/ui/pro-table';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import SearchInput from '@/components/ui/SearchInput.vue';
import RowActions from '@/components/ui/RowActions.vue';
import { usePagination } from '@/composables/use-pagination';
import { dialog, toastSuccess, toastWarning } from '@/api/toast';
import { formatBatchSkipped } from '@/utils/batch-skip';
import { tagDisabled } from '@/styles/tokens';
import CustomerDetailDrawer from './CustomerDetailDrawer.vue';

// 停用 Tag 专属灰：与其他列表口径统一（此前是独有的深色 chip，2026-10-04 归一）
const DISABLED_TAG_COLOR = tagDisabled;

/**
 * 客户管理（REQUIREMENTS 3.1/5.7）：筛选（搜索 + 隐藏停用）+ 批量删除 + 操作列
 * （查看/更多：修改、停用、删除）；新增/编辑跳 CustomerForm 页面表单；名称唯一由后端拦截。
 * 2026-10-16 状态 select 改「隐藏停用客户」checkbox（销售「隐藏作废单据」同款范式）。
 */
const router = useRouter();
const queryClient = useQueryClient();

// ---------------- 列表状态（搜索为"草稿 + 应用"两态，回车才生效） ----------------
const keywordsDraft = ref('');
const keywords = ref('');
const { page, pageSize, setPage } = usePagination();

// 视图开关（checkbox，即改即查；销售「隐藏作废单据」同款范式；2026-10-16 替代状态 select）：
// 默认不勾，档案管理视角含停用（与商品/库存「默认隐藏」相反是有意为之）
const hideDisabled = ref(false);
function onHideDisabled(v: boolean) {
  hideDisabled.value = v;
  setPage(1);
}
/** 顶部搜索：回车应用草稿 */
function applySearch() {
  keywords.value = keywordsDraft.value.trim();
  setPage(1);
}

const listQuery = useQuery({
  queryKey: ['customer', 'list', { page, pageSize, keyword: keywords, hideDisabled }],
  queryFn: () =>
    customerApi.customerList({
      page: page.value,
      pageSize: pageSize.value,
      keyword: keywords.value || undefined,
      status: hideDisabled.value ? CUSTOMER_STATUS.ENABLED : undefined,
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

const { mutateAsync: deleteMutate } = useMutation({
  mutationFn: (row: CustomerDto) =>
    customerApi.customerDelete({ id: row.id, version: row.version }),
  onSuccess: () => {
    toastSuccess('删除成功');
    void queryClient.invalidateQueries({ queryKey: ['customer'] });
  },
});
/** 操作列"删除"确认（下拉内放不下 Popconfirm，与批量删除同用 dialog） */
function confirmDelete(row: CustomerDto) {
  dialog.warning({
    title: '删除客户',
    content: `删除后不可恢复，确定删除「${row.name}」？`,
    positiveText: '删除',
    negativeText: '取消',
    onPositiveClick: () => deleteMutate(row),
  });
}

// ---------------- 批量操作（多选行 → 删除，仅此一项） ----------------
// 行选择走 ProTable 原生通道：selectedKeys = rowKey(id) 取值，跨页保持
const selectedKeys = ref<string[]>([]);
const selectedCount = computed(() => selectedKeys.value.length);

const BATCH_ACTIONS: DropdownOption[] = [
  { label: CUSTOMER_STATUS_NAMES[CUSTOMER_STATUS.ENABLED], key: 'enable' },
  { label: CUSTOMER_STATUS_NAMES[CUSTOMER_STATUS.DISABLED], key: 'disable' },
  { label: '删除', key: 'delete' },
];

function afterBatch() {
  selectedKeys.value = [];
  void queryClient.invalidateQueries({ queryKey: ['customer'] });
}

// 批量删除：被销售单/退货单引用的客户由服务端跳过并回报
const { mutate: batchDeleteMutate, isPending: batching } = useMutation({
  mutationFn: (ids: string[]) => customerApi.customerBatchDelete({ ids }),
  onSuccess: (r) => {
    if (r.deleted) toastSuccess(`已删除 ${r.deleted} 个客户`);
    if (r.skipped.length) {
      toastWarning(`${formatBatchSkipped(r.skipped)}，未删除`);
    }
    afterBatch();
  },
});

// 批量启停（商品批量启停同口径）：updateMany 幂等可逆，不设确认；停用=退出开单候选
const { mutate: batchStatusMutate, isPending: statusBatching } = useMutation({
  mutationFn: (input: { ids: string[]; status: CustomerStatus }) =>
    customerApi.customerBatchStatus(input),
  onSuccess: (r, input) => {
    const label = CUSTOMER_STATUS_NAMES[input.status];
    const missing = r.skipped.filter((s) => s.reason === BATCH_SKIP_REASON.MISSING).length;
    if (r.updated === 0 && missing === 0) {
      toastSuccess(`所选客户均已是${label}状态，无需变更`);
    } else if (r.updated === 0) {
      toastSuccess(`所选 ${missing} 个客户已不存在（可能刚被他人删除），请刷新列表`);
    } else {
      const base =
        input.status === CUSTOMER_STATUS.ENABLED
          ? `已启用 ${r.updated} 个客户`
          : `已停用 ${r.updated} 个客户（退出开单候选，历史单据不受影响）`;
      toastSuccess(missing > 0 ? `${base}；${missing} 个已不存在` : base);
    }
    afterBatch();
  },
});

function confirmBatchDelete(ids: string[]) {
  dialog.warning({
    title: '批量删除客户',
    content: `确定删除已选的 ${ids.length} 个客户？已有销售单或退货单的客户会被跳过。`,
    positiveText: '删除',
    negativeText: '取消',
    onPositiveClick: () => batchDeleteMutate(ids),
  });
}

function onBatchAction(key: string | number) {
  if (!selectedKeys.value.length) {
    toastWarning('请先勾选客户');
    return;
  }
  if (key === 'enable') batchStatusMutate({ ids: [...selectedKeys.value], status: CUSTOMER_STATUS.ENABLED });
  if (key === 'disable') batchStatusMutate({ ids: [...selectedKeys.value], status: CUSTOMER_STATUS.DISABLED });
  if (key === 'delete') confirmBatchDelete([...selectedKeys.value]);
}

// ---------------- 操作列：查看详情 / 更多（停用、修改、删除） ----------------
const { mutateAsync: toggleStatusMutate } = useMutation({
  mutationFn: (row: CustomerDto) =>
    customerApi.customerUpdate({
      id: row.id,
      version: row.version,
      status:
        row.status === CUSTOMER_STATUS.ENABLED ? CUSTOMER_STATUS.DISABLED : CUSTOMER_STATUS.ENABLED,
    }),
  onSuccess: (r) => {
    toastSuccess(r.status === CUSTOMER_STATUS.ENABLED ? '已启用' : '已停用（退出开单候选，历史单据不受影响）');
    void queryClient.invalidateQueries({ queryKey: ['customer'] });
  },
});
function rowMoreActions(row: CustomerDto): DropdownOption[] {
  return [
    { label: '修改', key: 'edit' },
    { label: CUSTOMER_STATUS_NAMES[row.status === CUSTOMER_STATUS.ENABLED ? CUSTOMER_STATUS.DISABLED : CUSTOMER_STATUS.ENABLED], key: 'toggle' },
    { label: '删除', key: 'delete' },
  ];
}
function onMoreAction(row: CustomerDto, key: string | number) {
  if (key === 'toggle') toggleStatusMutate(row);
  if (key === 'edit') openEdit(row);
  if (key === 'delete') confirmDelete(row);
}

function rowActionsOf(row: CustomerDto) {
  return [
    { key: 'view', label: '查看', onClick: () => openDetail(row) },
  ];
}

const columns = computed<ProColumn[]>(() => [
  { key: 'name', title: '客户名称', width: 200 },
  { key: 'contact', title: '联系人', width: 100, format: (row) => String(row.contact ?? '') },
  { key: 'phone', title: '联系电话', width: 130, format: (row) => String(row.phone ?? '') },
  { key: 'email', title: '邮箱', width: 170, format: (row) => String(row.email ?? '') },
  { key: 'remark', title: '备注', minWidth: 120, format: (row) => String(row.remark ?? '') },
  { key: 'status', title: '状态', width: 80, align: 'center', slot: 'status' },
  { key: 'actions', title: '操作', width: 240, align: 'center', fixed: 'right', slot: 'actions' },
]);

// 行双击打开详情抽屉（勾选框列与操作列不触发；key 由 ProTable 的 row-dblclick 负载给出）
function onRowDblclick(row: CustomerDto, _index: number, key: string | undefined) {
  if (!key || key === 'actions') return;
  detailRow.value = row;
}
</script>

<template>
  <list-shell>
    <template #filter>
      <div class="flex flex-wrap items-center gap-3">
        <search-input
          v-model:value="keywordsDraft"
          placeholder="名称 / 联系人 / 电话 / 备注"
          style="width: 300px"
          @keyup.enter="applySearch"
          @search="applySearch"
        />
        <n-checkbox
          :checked="hideDisabled"
          @update:checked="onHideDisabled"
        >
          隐藏停用客户
        </n-checkbox>
      </div>
    </template>
    <template #toolbar>
      <n-button
        type="primary"
        @click="openCreate"
      >
        <template #icon>
          <ui-icon
            name="plus"
            :size="14"
          />
        </template>
        新增客户
      </n-button>
      <n-dropdown
        trigger="hover"
        :options="BATCH_ACTIONS"
        :disabled="!selectedCount"
        @select="onBatchAction"
      >
        <n-button
          icon-placement="right"
          :disabled="!selectedCount"
          :loading="batching || statusBatching"
        >
          <template #icon>
            <ui-icon name="chevron-down" />
          </template>
          批量操作{{ selectedCount ? `（${selectedCount}）` : '' }}
        </n-button>
      </n-dropdown>
    </template>
    <template #toolbar-right>
      <n-button @click="() => refetch()">
        <template #icon>
          <ui-icon
            name="refresh"
            :size="14"
          />
        </template>
      </n-button>
    </template>

    <pro-table
      v-model:selected-keys="selectedKeys"
      v-model:page="page"
      v-model:page-size="pageSize"
      row-key="id"
      persistence-key="customer.list"
      caption="客户列表"
      selectable
      remote
      :columns="columns"
      :data="listData?.list ?? []"
      :loading="isFetching"
      :pagination="{ mode: 'remote', total: listData?.total ?? 0 }"
      @row-dblclick="onRowDblclick"
    >
      <template #status="{ row }">
        <n-tag
          v-if="row.status != null"
          size="small"
          :bordered="false"
          :type="row.status === CUSTOMER_STATUS.ENABLED ? 'success' : undefined"
          :color="row.status === CUSTOMER_STATUS.ENABLED ? undefined : DISABLED_TAG_COLOR"
        >
          {{ CUSTOMER_STATUS_NAMES[row.status as CustomerStatus] }}
        </n-tag>
      </template>
      <template #actions="{ row }">
        <row-actions
          :actions="rowActionsOf(row as CustomerDto)"
          :more="rowMoreActions(row as CustomerDto)"
          :gap="3"
          @more-select="(key: string | number) => onMoreAction(row as CustomerDto, key)"
        />
      </template>
    </pro-table>

    <customer-detail-drawer
      :detail-row="detailRow"
      @close="detailRow = null"
      @edit="openEdit"
    />
  </list-shell>
</template>
