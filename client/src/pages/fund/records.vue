<script setup lang="ts">
defineOptions({ name: 'FundRecords' });
import ListShell from '@/components/shells/ListShell.vue';
import { NButton, NDatePicker, NPopconfirm, NSelect, NTag } from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { PAYMENT_METHOD_NAMES, type PaymentMethod, type PaymentRecordDto } from '@butler/api-contracts';
import { fundApi } from '@/api/fund';
import { DataTable, cellRendererFn, type DataTableColumn } from '@/components/ui/data-table';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import SearchInput from '@/components/ui/SearchInput.vue';
import { useDebounced } from '@/composables/use-debounced';
import { usePagination } from '@/composables/use-pagination';
import { usePermission } from '@/composables/use-permission';
import { toastSuccess } from '@/api/toast';
import { money } from '@/utils/format';
import PaymentEditModal from './PaymentEditModal.vue';
import type { PaymentEditTarget } from './PaymentEditModal.vue';

/**
 * 收付款记录（3.5）：登记收款（SK）/付款（FK），可改可删（删除仅管理员）。
 * 任何变更后服务端 FIFO 重算该往来方全部单据付款状态（E5）。
 * 按类型/业务日期范围筛选，汇总（笔数/金额/按支付方式）与列表同口径（3.5）。
 */

type PayType = 'receipt' | 'payment';

const queryClient = useQueryClient();
const { has } = usePermission();
const canPay = has('fund.pay');
const canVoid = has('sale.void');

const type = ref<PayType | null>(null);
const keyword = ref('');
const range = ref<[string, string] | null>(null);
const debouncedKeyword = useDebounced(keyword);
const { page, pageSize, setPage, pagination } = usePagination();

const startDate = computed(() => range.value?.[0] ?? null);
const endDate = computed(() => range.value?.[1] ?? null);

const listQuery = useQuery({
  queryKey: ['fund', 'payment', 'list', { page, pageSize, type, keyword: debouncedKeyword, startDate, endDate }],
  queryFn: () =>
    fundApi.paymentList({
      page: page.value,
      pageSize: pageSize.value,
      type: type.value ?? undefined,
      keyword: debouncedKeyword.value || undefined,
      startDate: startDate.value,
      endDate: endDate.value,
    }),
  placeholderData: (prev) => prev,
});
const { data: listData, isFetching, refetch } = listQuery;

const editing = ref<PaymentEditTarget | null>(null);
const creating = ref(false);
const editingRow = computed<PaymentRecordDto | null>(
  () =>
    (editing.value != null
      ? (listData.value?.list.find((r) => r.id === editing.value!.id) ?? null)
      : null) ?? null,
);

const { mutate: deleteMutate } = useMutation({
  mutationFn: (id: number) => fundApi.paymentDelete({ id }),
  onSuccess: () => {
    toastSuccess('已删除（余额已重算）');
    void queryClient.invalidateQueries({ queryKey: ['fund'] });
  },
});

const columns = computed<DataTableColumn<PaymentRecordDto>[]>(() => [
  { field: 'paymentNo', headerName: '单号', width: 160 },
  {
    field: 'type',
    headerName: '类型',
    width: 80,
    cellRenderer: cellRendererFn<PaymentRecordDto, PayType>((p) =>
      p.value === 'receipt'
        ? h(NTag, { type: 'success' }, () => '收款')
        : h(NTag, { type: 'warning' }, () => '付款'),
    ),
  },
  {
    colId: 'party',
    headerName: '客户/供应商',
    flex: 1,
    minWidth: 140,
    tooltipField: 'customerName',
    valueGetter: (p) => p.data?.customerName ?? p.data?.supplierName ?? '—',
  },
  { field: 'amount', headerName: '金额', width: 110, valueFormatter: (p) => money(p.value) },
  {
    field: 'paymentMethod',
    headerName: '方式',
    width: 90,
    valueFormatter: (p) => (p.value != null ? PAYMENT_METHOD_NAMES[p.value as PaymentMethod] : ''),
  },
  { field: 'bizDate', headerName: '业务日期', width: 110 },
  {
    field: 'remark',
    headerName: '备注',
    width: 180,
    tooltipField: 'remark',
    valueFormatter: (p) => p.value ?? '—',
  },
  { field: 'creatorName', headerName: '经办人', width: 90 },
  ...(canPay
    ? [
        {
          colId: 'actions',
          headerName: '操作',
          width: 130,
          pinned: 'right' as const,
          cellRenderer: cellRendererFn<PaymentRecordDto, unknown>((p) => {
            const record = p.data;
            if (!record) return h('span');
            const buttons: ReturnType<typeof h>[] = [
              h(
                NButton,
                {
                  text: true,
                  type: 'primary',
                  size: 'small',
                  onClick: () => (editing.value = { id: record.id, updatedAt: record.updatedAt }),
                },
                () => '编辑',
              ),
            ];
            if (canVoid) {
              buttons.push(
                h(
                  NPopconfirm,
                  { onPositiveClick: () => deleteMutate(record.id) },
                  {
                    default: () => '删除后相关单据收款状态将重算，确认？',
                    trigger: () => h(NButton, { text: true, type: 'error', size: 'small' }, () => '删除'),
                  },
                ),
              );
            }
            return h('span', { style: { display: 'inline-flex', gap: '4px' } }, buttons);
          }),
        },
      ]
    : []),
]);

function onTypeChange(v: string | null) {
  type.value = v as PayType | null;
  setPage(1);
}

function onRangeChange(v: [string, string] | null) {
  range.value = v;
  setPage(1);
}

function openCreate() {
  creating.value = true;
  editing.value = null;
}

function closePaymentModal() {
  creating.value = false;
  editing.value = null;
}
</script>

<template>
  <list-shell>
    <h4 class="text-xl font-semibold leading-[1.35] text-black/88">
      收付款记录
    </h4>
    <div style="margin-bottom: 12px; display: flex; gap: 8px; flex-wrap: wrap; align-items: center">
      <n-select
        :value="type"
        placeholder="类型"
        style="width: 110px"
        clearable
        :options="[
          { value: 'receipt', label: '收款' },
          { value: 'payment', label: '付款' },
        ]"
        @update:value="onTypeChange"
      />
      <search-input
        :search-button="false"
        v-model:value="keyword"
        placeholder="单号 / 客户 / 供应商"
        style="width: 220px"
        @update:value="() => setPage(1)"
      />
      <n-date-picker
        :formatted-value="range"
        type="daterange"
        value-format="yyyy-MM-dd"
        formatted-value-format="yyyy-MM-dd"
        clearable
        @update:formatted-value="onRangeChange"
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
        v-if="canPay"
        type="primary"
        @click="openCreate"
      >
        <template #icon>
          <ui-icon
            name="plus"
            :size="14"
          />
        </template>
        登记收付款
      </n-button>
    </div>

    <p
      v-if="listData?.summary"
      style="color: rgba(0, 0, 0, 0.45); margin-bottom: 8px"
    >
      共 <strong>{{ listData.summary.totalCount }}</strong> 笔，合计
      <strong>{{ money(listData.summary.totalAmount) }}</strong>
      <n-tag
        v-for="m in listData.summary.byMethod"
        :key="m.paymentMethod"
        style="margin-left: 8px"
      >
        {{ PAYMENT_METHOD_NAMES[m.paymentMethod as PaymentMethod] ?? m.paymentMethod }} {{ m.count }} 笔
        {{ money(m.amount) }}
      </n-tag>
    </p>

    <data-table
      row-key="id"
      persistence-key="fund.records"
      :columns="columns"
      :row-data="listData?.list"
      :loading="isFetching"
      :pagination="pagination(listData?.total ?? 0)"
    />

    <payment-edit-modal
      v-if="creating || editing != null"
      :creating="creating"
      :editing="editing"
      :initial="editingRow"
      @close="closePaymentModal"
    />
  </list-shell>
</template>
