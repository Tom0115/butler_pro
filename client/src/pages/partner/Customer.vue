<script setup lang="ts">
import ListShell from '@/components/shells/ListShell.vue';

defineOptions({ name: 'CustomerList' });
import { NButton, NDropdown, NTag } from 'naive-ui';
import type { DropdownOption } from 'naive-ui';
import dayjs from 'dayjs';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import {
  CUSTOMER_STATUS,
  CUSTOMER_STATUS_NAMES,
  type CustomerDto,
} from '@butler/api-contracts';
import { partnerApi } from '@/api/partner';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn } from '@/components/ui/pro-table';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import SearchInput from '@/components/ui/SearchInput.vue';
import { usePermission } from '@/composables/use-permission';
import { usePagination } from '@/composables/use-pagination';
import { dialog, toastSuccess, toastWarning } from '@/api/toast';
import { tagDisabled } from '@/styles/tokens';
import { money } from '@/utils/format';
import CustomerDetailDrawer from './CustomerDetailDrawer.vue';
import FundPaymentModal from './FundPaymentModal.vue';

// 停用 Tag 专属灰：与其他列表口径统一（此前是独有的深色 chip，2026-10-04 归一）
const DISABLED_TAG_COLOR = tagDisabled;

/**
 * 客户管理（REQUIREMENTS 3.1/5.7）：筛选（搜索 + 隐藏停用 + 有欠款）+ 批量删除 + 操作列
 * （查看/收款/对账/更多：修改、停用、删除；对账跳对账单工作台带客户+本月期间）；
 * 新增/编辑跳 PartnerForm 页面表单；名称唯一由后端拦截。
 * 2026-10-13 资金往来回归：欠款余额列/有欠款筛选/收款入口（收款按客户记总数不核销，
 * 余额全流水推导零存储）。
 * 2026-10-16 状态 select 改「隐藏停用客户」checkbox（销售「隐藏作废单据」同款范式）：
 * 默认不勾——停用客户仍可能有欠款，默认隐藏会让催账对象从默认视图消失。
 */
const router = useRouter();
const queryClient = useQueryClient();
const { has } = usePermission();
const canManage = has('partner.manage');
const canFund = has('fund.manage');
const canFundView = has('fund.view');

// ---------------- 列表状态（搜索为"草稿 + 应用"两态，回车才生效） ----------------
const keywordsDraft = ref('');
const keywords = ref('');
const { page, pageSize, setPage } = usePagination();

// 视图开关（checkbox，即改即查；销售「隐藏作废单据」同款范式；2026-10-16 替代状态 select）：
// 默认不勾，档案管理视角含停用——停用客户只是退出开单候选，仍可能有欠款，默认隐藏会让
// 催账对象从默认视图消失（与商品/库存「默认隐藏」相反是有意为之）
const hideDisabled = ref(false);
function onHideDisabled(v: boolean) {
  hideDisabled.value = v;
  setPage(1);
}
// 有欠款筛选（2026-10-13 资金往来回归）：余额 > 0 的客户（催账清单一键拉出），即改即查
const hasDebt = ref(false);
function onHasDebt(v: boolean) {
  hasDebt.value = v;
  setPage(1);
}
/** 顶部搜索：回车应用草稿 */
function applySearch() {
  keywords.value = keywordsDraft.value.trim();
  setPage(1);
}

const listQuery = useQuery({
  queryKey: ['partner', 'customer', 'list', { page, pageSize, keyword: keywords, hideDisabled, hasDebt }],
  queryFn: () =>
    partnerApi.customerList({
      page: page.value,
      pageSize: pageSize.value,
      keyword: keywords.value || undefined,
      status: hideDisabled.value ? 'enabled' : undefined,
      hasDebt: hasDebt.value || undefined,
    }),
  placeholderData: (prev) => prev,
});
const { data: listData, isFetching, refetch } = listQuery;

// ---------------- 收款（fund.manage）：客户级事实，不做单据核销 ----------------

const paymentTarget = ref<CustomerDto | null>(null);
const paymentModalShow = ref(false);
function openPayment(row: CustomerDto) {
  paymentTarget.value = row;
  paymentModalShow.value = true;
}

// ---------------- 新增 / 编辑：跳独立页面表单 ----------------
function openCreate() {
  void router.push('/customer/create');
}
function openEdit(row: CustomerDto) {
  void router.push(`/customer/edit/${row.id}`);
}

// ---------------- 对账（2026-10-16 列表行内直达）：跳客户对账单工作台，预设该客户 + 本月期间（抽屉入口同款） ----------------
function openStatement(row: CustomerDto) {
  const from = dayjs().startOf('month').format('YYYY-MM-DD');
  const to = dayjs().format('YYYY-MM-DD');
  void router.push({ path: '/customer/statement', query: { customerId: String(row.id), from, to } });
}

// ---------------- 详情抽屉：行双击或操作列"查看详情"打开 ----------------
const detailRow = ref<CustomerDto | null>(null);
function openDetail(row: CustomerDto) {
  detailRow.value = row;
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
// 行选择走 ProTable 原生通道：selectedKeys = rowKey(id) 取值，跨页保持
const selectedKeys = ref<number[]>([]);
const selectedCount = computed(() => selectedKeys.value.length);

const BATCH_ACTIONS: DropdownOption[] = [
  { label: '启用', key: 'enable' },
  { label: '停用', key: 'disable' },
  { label: '删除', key: 'delete' },
];

function afterBatch() {
  selectedKeys.value = [];
  void queryClient.invalidateQueries({ queryKey: ['partner', 'customer'] });
}

// 批量删除：被销售单/退货单引用的客户由服务端跳过并回报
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

// 批量启停（商品批量启停同口径）：updateMany 幂等可逆，不设确认；停用=退出开单候选
const { mutate: batchStatusMutate, isPending: statusBatching } = useMutation({
  mutationFn: (input: { ids: number[]; status: 'enabled' | 'disabled' }) =>
    partnerApi.customerBatchStatus(input),
  onSuccess: (r, input) => {
    toastSuccess(
      input.status === CUSTOMER_STATUS.ENABLED
        ? `已启用 ${r.updated} 个客户`
        : `已停用 ${r.updated} 个客户（退出开单候选，历史单据不受影响）`,
    );
    afterBatch();
  },
});

function confirmBatchDelete(ids: number[]) {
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
  if (key === 'enable') batchStatusMutate({ ids: [...selectedKeys.value], status: 'enabled' });
  if (key === 'disable') batchStatusMutate({ ids: [...selectedKeys.value], status: 'disabled' });
  if (key === 'delete') confirmBatchDelete([...selectedKeys.value]);
}

// ---------------- 操作列：查看详情 / 更多（停用、修改、删除） ----------------
/** 行内启停（2026-09-24）：update 是全量替换语义（无 optional 缺省），行数据现成全字段原样回传 + 翻转状态 */
const { mutateAsync: toggleStatusMutate } = useMutation({
  mutationFn: (row: CustomerDto) =>
    partnerApi.customerUpdate({
      id: row.id,
      name: row.name,
      contact: row.contact,
      phone: row.phone,
      address: row.address,
      email: row.email,
      wechat: row.wechat,
      taxNo: row.taxNo,
      bankName: row.bankName,
      bankAccount: row.bankAccount,
      remark: row.remark,
      status: row.status === CUSTOMER_STATUS.ENABLED ? 'disabled' : 'enabled',
    }),
  onSuccess: (r) => {
    toastSuccess(r.status === CUSTOMER_STATUS.ENABLED ? '已启用' : '已停用（退出开单候选，历史单据不受影响）');
    void queryClient.invalidateQueries({ queryKey: ['partner', 'customer'] });
  },
});
function rowMoreActions(row: CustomerDto): DropdownOption[] {
  return [
    { label: '修改', key: 'edit' },
    { label: row.status === CUSTOMER_STATUS.ENABLED ? '停用' : '启用', key: 'toggle' },
    { label: '删除', key: 'delete' },
  ];
}
function onMoreAction(row: CustomerDto, key: string | number) {
  if (key === 'toggle') toggleStatusMutate(row);
  if (key === 'edit') openEdit(row);
  if (key === 'delete') confirmDelete(row);
}

const columns = computed<ProColumn[]>(() => [
  { key: 'name', title: '客户名称', width: 200 },
  { key: 'contact', title: '联系人', width: 100, format: (row) => String(row.contact ?? '') },
  { key: 'phone', title: '联系电话', width: 130, format: (row) => String(row.phone ?? '') },
  { key: 'email', title: '邮箱', width: 170, format: (row) => String(row.email ?? '') },
  // 欠款（2026-10-13 资金往来回归；2026-10-16 用户定稿去「余额」口语化）：正红=客户欠 / 负=预收 / 0 弱色
  { key: 'balance', title: '欠款', width: 110, align: 'right', slot: 'balance' },
  { key: 'remark', title: '备注', minWidth: 120, format: (row) => String(row.remark ?? '') },
  { key: 'status', title: '状态', width: 80, align: 'center', slot: 'status' },
  ...(canManage
    ? [{ key: 'actions', title: '操作', width: 240, align: 'center' as const, fixed: 'right' as const, slot: 'actions' }]
    : []),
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
        <n-checkbox
          :checked="hasDebt"
          @update:checked="onHasDebt"
        >
          有欠款
        </n-checkbox>
      </div>
    </template>
    <template #toolbar>
      <template v-if="canManage">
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
      :summary="listData?.totals ?? []"
      summary-label="合计"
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
          {{ CUSTOMER_STATUS_NAMES[row.status as 'enabled' | 'disabled'] }}
        </n-tag>
      </template>
      <template #balance="{ row }">
        <span
          class="tabular-nums"
          :class="Number((row as CustomerDto).balance ?? 0) > 0 ? 'font-medium text-error' : 'text-weak'"
        >
          {{ money((row as CustomerDto).balance ?? '0.00') }}
        </span>
      </template>
      <template
        v-if="canManage"
        #actions="{ row }"
      >
        <span class="inline-flex gap-3">
          <n-button
            text
            type="primary"
            size="small"
            @click="openDetail(row as CustomerDto)"
          >
            查看
          </n-button>
          <n-button
            v-if="canFund"
            text
            type="primary"
            size="small"
            @click="openPayment(row as CustomerDto)"
          >
            收款
          </n-button>
          <n-button
            v-if="canFundView"
            text
            type="primary"
            size="small"
            @click="openStatement(row as CustomerDto)"
          >
            对账
          </n-button>
          <n-dropdown
            trigger="click"
            :options="rowMoreActions(row as CustomerDto)"
            @select="(key: string | number) => onMoreAction(row as CustomerDto, key)"
          >
            <n-button
              text
              type="primary"
              size="small"
            >
              更多
            </n-button>
          </n-dropdown>
        </span>
      </template>
    </pro-table>

    <customer-detail-drawer
      :detail-row="detailRow"
      @close="detailRow = null"
      @edit="openEdit"
      @payment="openPayment"
    />

    <fund-payment-modal
      v-model:show="paymentModalShow"
      :customer-id="paymentTarget?.id ?? null"
      :customer-name="paymentTarget?.name ?? null"
      @saved="() => {
        queryClient.invalidateQueries({ queryKey: ['partner', 'customer'] });
        queryClient.invalidateQueries({ queryKey: ['fund'] });
      }"
    />
  </list-shell>
</template>
