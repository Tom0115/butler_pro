<script setup lang="ts">
import ListShell from '@/components/shells/ListShell.vue';
import {
  NButton,
  NCheckbox,
  NDatePicker,
  NDropdown,
  NTag,
} from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import {
  PAYMENT_STATUS_NAMES,
  type PaymentDto,
  type PaymentStatus,
} from '@butler/api-contracts';
import { fundApi } from '@/api/fund';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn, ProRow } from '@/components/ui/pro-table';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import SearchBar from '@/components/ui/SearchBar.vue';
import SearchInput from '@/components/ui/SearchInput.vue';
import FieldRow from '@/components/ui/field-row/FieldRow.vue';
import CustomerSelect from '@/components/domain/CustomerSelect.vue';
import { usePagination } from '@/composables/use-pagination';
import { usePermission } from '@/composables/use-permission';
import { confirmWithReason } from '@/composables/confirm-with-reason';
import { toastSuccess, toastWarning } from '@/api/toast';
import { money } from '@/utils/format';
import { downloadFundXlsx } from './export-xlsx';
import PaymentDetailDrawer from './PaymentDetailDrawer.vue';

defineOptions({ name: 'PaymentList' });

const STATUS_COLOR: Record<PaymentStatus, 'success' | 'default'> = {
  completed: 'success',
  cancelled: 'default',
};
function statusOf(row: ProRow): { type: 'success' | 'default'; text: string } {
  const v = (row as PaymentDto).status;
  return { type: v != null ? STATUS_COLOR[v] : 'default', text: v != null ? PAYMENT_STATUS_NAMES[v] : '' };
}

/**
 * 收款单列表（2026-10-15 收款单页面化；同日上生产补齐）：收款单 = 客户级资金流水
 * （正收负退 + 单上优惠），与销售单解耦不做核销。筛选（关键词/客户/日期窗/隐藏作废）；
 * 表尾合计 = 当前筛选全量（笔数/收款/退款/优惠 + 按方式日结段，服务端给段前端透传）；
 * 导出当前筛选全量（上限 5000）；作废仅管理员（fund.void）。
 */
const router = useRouter();
const queryClient = useQueryClient();
const { has } = usePermission();
const canManage = has('fund.manage');
const canVoid = has('fund.void');

const keywordsDraft = ref('');
const keywords = ref('');
const customerId = ref<number | undefined>();
const dateRange = ref<[string, string] | null>(null);
const hideCancelled = ref(true);
const advOpen = ref(false);
const { page, pageSize, setPage } = usePagination();

function applySearch() {
  keywords.value = keywordsDraft.value.trim();
  setPage(1);
}
function onCustomer(v: number | undefined) {
  customerId.value = v;
  setPage(1);
}
function onDateRange(v: [string, string] | null) {
  dateRange.value = v;
  setPage(1);
}
function onHideCancelled(v: boolean) {
  hideCancelled.value = v;
  setPage(1);
}

// 列表查询参数（查询与导出共用一份，防两处漂移——销售列表同款）
function listQueryParams(p: number, ps: number) {
  return {
    page: p,
    pageSize: ps,
    keyword: keywords.value || undefined,
    customerId: customerId.value,
    dateFrom: dateRange.value?.[0],
    dateTo: dateRange.value?.[1],
    hideCancelled: hideCancelled.value,
  };
}

// 注意：@tanstack/vue-query v5 的 useQuery 返回「普通对象 + 自定义 ref」——模板/绑定里
// 嵌套取 `listQuery.data` 不会自动解包（拿到 ref 壳），必须解构成顶层 ref 再用（坑 63）
const { data: listData, isFetching: listFetching, refetch: refetchList } = useQuery({
  queryKey: ['fund', 'payment-list', { page, pageSize, keywords, customerId, dateRange, hideCancelled }],
  queryFn: () => fundApi.paymentList(listQueryParams(page.value, pageSize.value)),
  placeholderData: (prev) => prev,
});

// ---------------- 导出 Excel（当前筛选全量，照销售列表范式；上限 5000） ----------------

const EXPORT_PAGE = 100;
const EXPORT_LIMIT = 5000;
const exporting = ref(false);
// 结构类型而非 InstanceType<typeof ProTable>——SFC 泛型组件不满足构造器约束
const tableRef = ref<{ getVisibleColumns: () => ProColumn[] } | null>(null);
// 金额列出数值单元格（对账在 Excel 里可直接加总）
const AMOUNT_KEYS = new Set(['amount', 'writeOffAmount']);

function exportCellText(row: ProRow, col: { key: string; format?: (row: ProRow) => string }): string | number {
  const r = row as PaymentDto;
  if (AMOUNT_KEYS.has(col.key)) return Number(String(r[col.key as keyof PaymentDto] ?? '0'));
  if (col.key === 'paymentNo') return r.paymentNo;
  if (col.key === 'status') return statusOf(row).text;
  if (col.format) return col.format(row);
  return String(r[col.key as keyof PaymentDto] ?? '');
}

async function onExport() {
  if (exporting.value) return;
  exporting.value = true;
  try {
    const first = await fundApi.paymentList(listQueryParams(1, EXPORT_PAGE));
    if (first.total === 0) {
      toastWarning('当前筛选没有可导出的单据');
      return;
    }
    if (first.total > EXPORT_LIMIT) {
      toastWarning(`命中 ${first.total} 笔，超出导出上限 ${EXPORT_LIMIT}——请收窄条件（如按月导出）`);
      return;
    }
    const all = [...first.list];
    for (let p = 2; p <= Math.ceil(first.total / EXPORT_PAGE); p++) {
      all.push(...(await fundApi.paymentList(listQueryParams(p, EXPORT_PAGE))).list);
    }
    const cols = (tableRef.value?.getVisibleColumns() ?? []).filter((c) => c.key !== 'actions');
    const aoa: (string | number)[][] = [cols.map((c) => c.title)];
    for (const row of all) aoa.push(cols.map((c) => exportCellText(row, c)));
    const range = dateRange.value ? `${dateRange.value[0]}~${dateRange.value[1]}` : '全部';
    downloadFundXlsx(aoa, `收款单_${range}.xlsx`);
    toastSuccess(`已导出 ${all.length} 笔`);
  } finally {
    exporting.value = false;
  }
}

// ---------------- 作废（管理员）：留痕不删，客户余额随之回滚 ----------------

const { mutate: cancelMutate } = useMutation({
  mutationFn: (input: { id: number; cancelReason: string | null }) =>
    fundApi.paymentCancel(input),
  onSuccess: () => {
    toastSuccess('已作废');
    drawerId.value = null;
    void queryClient.invalidateQueries({ queryKey: ['fund'] });
    void queryClient.invalidateQueries({ queryKey: ['partner', 'customer'] });
  },
});

function onCancel(row: PaymentDto) {
  confirmWithReason({
    title: '作废收款单',
    content: `确认作废收款单 ${row.paymentNo}？客户余额将回滚这笔收款（${money(row.amount)}）。`,
    placeholder: '作废理由（可不填）',
    okText: '确认作废',
    required: false,
    onConfirm: (reason) =>
      new Promise<void>((resolve, reject) => {
        cancelMutate({ id: row.id, cancelReason: reason || null }, { onSuccess: () => resolve(), onError: reject });
      }),
  });
}

// ---------------- 编辑：跳开单页（tabKey 归一原位替换） ----------------

function onEdit(row: PaymentDto) {
  void router.push({ path: '/fund/payment/create', query: { edit: String(row.id) } });
}

// ---------------- 详情抽屉 ----------------

const drawerId = ref<number | null>(null);
const drawerShow = computed({
  get: () => drawerId.value != null,
  set: (v: boolean) => {
    if (!v) drawerId.value = null;
  },
});
const { data: detailData } = useQuery({
  queryKey: ['fund', 'payment-detail', drawerId],
  queryFn: () => fundApi.paymentDetail({ id: drawerId.value! }),
  enabled: computed(() => drawerId.value != null),
});

function openDetail(row: PaymentDto) {
  drawerId.value = row.id;
}

// ---------------- 列表列 ----------------

const listColumns = computed<ProColumn[]>(() => [
  { key: 'paymentNo', title: '收款单号', width: 160, slot: 'paymentNo' },
  { key: 'customerName', title: '客户', width: 160 },
  { key: 'amount', title: '收款金额', width: 110, align: 'right', slot: 'amount' },
  {
    key: 'writeOffAmount',
    title: '优惠',
    width: 90,
    align: 'right',
    format: (row) => {
      const v = (row as PaymentDto).writeOffAmount;
      return Number(v) > 0 ? money(v) : '—';
    },
  },
  { key: 'method', title: '收款方式', width: 100, format: (row) => String((row as PaymentDto).method ?? '—') },
  { key: 'status', title: '状态', width: 90, align: 'center', slot: 'status' },
  { key: 'paymentDate', title: '收款日期', width: 110 },
  { key: 'creatorName', title: '经手人', width: 90 },
  { key: 'remark', title: '备注', minWidth: 120, format: (row) => String((row as PaymentDto).remark ?? '') },
  { key: 'actions', title: '操作', width: 150, align: 'center', fixed: 'right', slot: 'actions' },
]);

const moreOptionsOf = (row: PaymentDto) =>
  row.canCancel && canVoid ? [{ label: '作废', key: 'void' }] : [];

function onMoreSelect(row: PaymentDto, key: string | number) {
  if (key === 'void') onCancel(row);
}
</script>

<template>
  <list-shell>
    <template #filter>
      <search-bar
        v-model:value="keywordsDraft"
        v-model:open="advOpen"
        filterable
        placeholder="收款单号 / 客户 / 备注 / 方式"
        search-width="300px"
        @search="applySearch"
      >
        <template #append>
          <span class="ml-2 inline-block w-[170px] align-middle">
            <customer-select
              :value="customerId ?? null"
              all-option
              include-disabled
              placeholder="全部客户"
              @update:value="onCustomer"
            />
          </span>
          <n-checkbox
            :checked="hideCancelled"
            class="ml-2"
            @update:checked="onHideCancelled"
          >
            隐藏作废单据
          </n-checkbox>
        </template>
      </search-bar>
      <search-bar-filters :open="advOpen">
        <field-row
          label="收款日期"
          label-width="72px"
          label-align="right"
          class="text-muted"
        >
          <n-date-picker
            :formatted-value="dateRange"
            type="daterange"
            clearable
            class="w-[260px]"
            value-format="yyyy-MM-dd"
            @update:formatted-value="onDateRange"
          />
        </field-row>
        <field-row
          label="关键词"
          label-width="72px"
          label-align="right"
          class="text-muted"
        >
          <search-input
            v-model:value="keywordsDraft"
            placeholder="与顶部搜索一致，回车查询"
            style="width: 300px"
            @keyup.enter="applySearch"
            @search="applySearch"
          />
        </field-row>
      </search-bar-filters>
    </template>
    <template #toolbar>
      <n-button
        v-if="canManage"
        type="primary"
        @click="router.push('/fund/payment/create')"
      >
        <template #icon>
          <ui-icon
            name="plus"
            :size="14"
          />
        </template>
        新增收款单
      </n-button>
      <n-button
        secondary
        :loading="exporting"
        @click="onExport"
      >
        <template #icon>
          <ui-icon
            name="download"
            :size="14"
          />
        </template>
        导出 Excel
      </n-button>
    </template>
    <template #toolbar-right>
      <n-button @click="() => refetchList()">
        <template #icon>
          <ui-icon
            name="refresh"
            :size="14"
          />
        </template>
      </n-button>
    </template>

    <pro-table
      ref="tableRef"
      v-model:page="page"
      v-model:page-size="pageSize"
      row-key="id"
      persistence-key="fund.payment.list"
      caption="收款单列表"
      remote
      :columns="listColumns"
      :data="listData?.list ?? []"
      :loading="listFetching"
      :pagination="{ mode: 'remote', total: listData?.total ?? 0 }"
      :summary="listData?.totals ?? []"
      summary-label="合计"
    >
      <template #paymentNo="{ row }">
        <n-button
          text
          type="primary"
          size="small"
          style="padding-left: 0"
          @click="openDetail(row as PaymentDto)"
        >
          {{ (row as PaymentDto).paymentNo }}
        </n-button>
      </template>
      <template #amount="{ row }">
        <span
          class="tabular-nums"
          :class="Number((row as PaymentDto).amount) < 0 ? 'text-error' : 'text-strong'"
        >
          {{ money((row as PaymentDto).amount) }}
        </span>
      </template>
      <template #status="{ row }">
        <n-tag
          size="small"
          :bordered="false"
          :type="statusOf(row).type"
        >
          {{ statusOf(row).text }}
        </n-tag>
      </template>
      <template #actions="{ row }">
        <span class="inline-flex items-center gap-2">
          <n-button
            text
            type="primary"
            size="small"
            @click="openDetail(row as PaymentDto)"
          >
            查看
          </n-button>
          <n-button
            v-if="(row as PaymentDto).canEdit && canManage"
            text
            type="primary"
            size="small"
            @click="onEdit(row as PaymentDto)"
          >
            修改
          </n-button>
          <n-dropdown
            v-if="moreOptionsOf(row as PaymentDto).length"
            trigger="click"
            :options="moreOptionsOf(row as PaymentDto)"
            @select="(key: string | number) => onMoreSelect(row as PaymentDto, key)"
          >
            <n-button
              text
              size="small"
            >
              更多
            </n-button>
          </n-dropdown>
        </span>
      </template>
    </pro-table>

    <payment-detail-drawer
      v-model:show="drawerShow"
      :detail="detailData"
      :can-manage="canManage"
      :can-void="canVoid"
      @cancel="onCancel"
      @edit="onEdit"
    />
  </list-shell>
</template>
