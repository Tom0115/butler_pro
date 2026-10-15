<script setup lang="ts">
import ListShell from '@/components/shells/ListShell.vue';
import { NButton, NCheckbox, NDatePicker } from 'naive-ui';
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import type { FundStatementDto, FundStatementRow } from '@butler/api-contracts';
import { fundApi } from '@/api/fund';
import CustomerSelect from '@/components/domain/CustomerSelect.vue';
import FundPaymentModal from '@/pages/partner/FundPaymentModal.vue';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import FieldRow from '@/components/ui/field-row/FieldRow.vue';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn } from '@/components/ui/pro-table';
import { usePagination } from '@/composables/use-pagination';
import { usePermission } from '@/composables/use-permission';
import { toastSuccess, toastWarning } from '@/api/toast';
import { downloadFundXlsx } from './export-xlsx';
import dayjs from 'dayjs';

defineOptions({ name: 'CustomerStatement' });

/** 客户对账单工作台（2026-10-15 二轮，管家婆式查询页）：期间/客户/显示明细筛选 +
 *  单据级分页表格（期初固定首行；显示明细 = 单据行下展开商品明细行）+ 收款（弹层预选
 *  客户）/ 打印票样 / 导出 Excel。口径见 /fund/customer-statement：期初 = 窗前全部
 *  流水 + 窗内期初欠款并入（不进明细行）；汇总分项 = 全窗口径；现结单不进对账单。
 *  打印/导出 PDF 走 /customer/statement/print 票样页（另存 PDF 由浏览器承接）。 */

const KIND_LABEL: Record<string, string> = {
  opening: '期初欠款',
  sale: '赊账销售',
  saleReturn: '赊账退货',
  payment: '收款',
};

const router = useRouter();
const queryClient = useQueryClient();
const { has } = usePermission();
const canManage = has('fund.manage');

// ---------------- 筛选（即改即查） ----------------

const customerId = ref<number | null>(Number(router.currentRoute.value.query.customerId) || null);
const dateFrom = ref<string>(String(router.currentRoute.value.query.from ?? '') || dayjs().startOf('month').format('YYYY-MM-DD'));
const dateTo = ref<string>(String(router.currentRoute.value.query.to ?? '') || dayjs().format('YYYY-MM-DD'));
const includeItems = ref(false);
const pill = ref<'month' | 'last' | ''>('month');
const { page, pageSize, setPage } = usePagination();

function pickRange(which: 'month' | 'last') {
  dateFrom.value = which === 'month' ? dayjs().startOf('month').format('YYYY-MM-DD') : dayjs().subtract(1, 'month').startOf('month').format('YYYY-MM-DD');
  dateTo.value = which === 'month' ? dayjs().format('YYYY-MM-DD') : dayjs().subtract(1, 'month').endOf('month').format('YYYY-MM-DD');
  pill.value = which;
  setPage(1);
}
function onFrom(v: string | null) {
  dateFrom.value = v ?? dateFrom.value;
  pill.value = '';
  setPage(1);
}
function onTo(v: string | null) {
  dateTo.value = v ?? dateTo.value;
  pill.value = '';
  setPage(1);
}
function onCustomer(v: number | undefined) {
  customerId.value = v ?? null;
  setPage(1);
}
function onIncludeItems(v: boolean) {
  includeItems.value = v;
}

// ---------------- 查询（remote 分页；汇总分项 = 全窗口径） ----------------

const queryParams = computed(() => ({
  customerId: customerId.value,
  dateFrom: dateFrom.value,
  dateTo: dateTo.value,
  includeItems: includeItems.value,
}));

// 注意：@tanstack/vue-query v5 的 useQuery 返回「普通对象 + 自定义 ref」——必须解构成
// 顶层 ref 再用（坑 63）
const { data: statementData, isFetching: listFetching, refetch: refetchList } = useQuery({
  queryKey: ['fund', 'statement', customerId, dateFrom, dateTo, includeItems, page, pageSize],
  queryFn: () =>
    fundApi.customerStatement({
      ...(queryParams.value as { customerId: number; dateFrom: string; dateTo: string; includeItems: boolean }),
      page: page.value,
      pageSize: pageSize.value,
    }),
  enabled: computed(() => customerId.value != null),
  placeholderData: (prev) => prev,
});

// ---------------- 平铺行（期初首行 + 单据行 + 商品明细行） ----------------

interface FlatRow extends Record<string, unknown> {
  __key: string;
  rowType: 'opening' | 'doc' | 'item';
  date?: string;
  refNo?: string;
  kindLabel?: string;
  productName?: string;
  spec?: string | null;
  unitName?: string | null;
  qty?: string;
  price?: string;
  receivable?: string;
  writeOff?: string;
  received?: string;
  amount?: string;
  balance?: string;
}

function flatten(dto: FundStatementDto): FlatRow[] {
  const out: FlatRow[] = [];
  out.push({ __key: 'opening', rowType: 'opening', kindLabel: KIND_LABEL.opening, balance: dto.openingBalance });
  for (const r of dto.rows) {
    out.push({
      __key: `${r.kind}-${r.refId}`,
      rowType: 'doc',
      date: r.date,
      refNo: r.refNo,
      kindLabel: KIND_LABEL[r.kind],
      receivable: r.receivable,
      writeOff: r.writeOff,
      received: r.received,
      amount: r.amount,
      balance: r.balance,
    });
    if (includeItems.value) {
      (r.items ?? []).forEach((it, i) => {
        out.push({
          __key: `${r.kind}-${r.refId}-i${i}`,
          rowType: 'item',
          productName: `└ ${it.productName}`,
          spec: it.spec,
          unitName: it.unitName,
          qty: it.qty,
          price: it.price,
          amount: it.amount,
        });
      });
    }
  }
  return out;
}

const flatRows = computed<FlatRow[]>(() => (statementData.value ? flatten(statementData.value) : []));
const signedCls = (v: string | undefined) => (Number(v ?? 0) > 0 ? 'text-error' : Number(v ?? 0) < 0 ? 'text-primary' : '');
// 负向分项展示（0 显示 0.00 不带负号）
const fmt = (v: string | undefined) => v ?? '0.00';
const negSeg = (v: string | undefined) => (Number(v ?? 0) === 0 ? fmt(v) : `-${fmt(v)}`);

// ---------------- 列（管家婆式；明细行仅商品/规格/单位/数量/单价列有值） ----------------

const listColumns = computed<ProColumn[]>(() => [
  { key: 'date', title: '业务日期', width: 100 },
  { key: 'refNo', title: '单据编号', width: 150 },
  { key: 'kindLabel', title: '单据类型', width: 95 },
  { key: 'productName', title: '商品', minWidth: 150 },
  { key: 'spec', title: '规格', width: 95 },
  { key: 'unitName', title: '单位', width: 65 },
  { key: 'qty', title: '数量', width: 85, align: 'right' },
  { key: 'price', title: '单价', width: 90, align: 'right' },
  { key: 'receivable', title: '应收金额', width: 105, align: 'right' },
  { key: 'writeOff', title: '优惠金额', width: 95, align: 'right' },
  { key: 'received', title: '实收金额', width: 105, align: 'right' },
  { key: 'amount', title: '欠款金额', width: 105, align: 'right', slot: 'amount' },
  { key: 'balance', title: '累计余额', width: 105, align: 'right', slot: 'balance' },
]);

// ---------------- 收款（弹层预选客户） ----------------

const paymentModalShow = ref(false);
function openPayment() {
  if (customerId.value == null) {
    toastWarning('请先选择客户');
    return;
  }
  paymentModalShow.value = true;
}

// ---------------- 打印票样 / 导出 Excel ----------------

function openPrint() {
  if (customerId.value == null) {
    toastWarning('请先选择客户');
    return;
  }
  // 新窗打开打印票样（A4），导出 PDF = 票样页浏览器"另存 PDF"
  window.open(`/customer/statement/print?customerId=${customerId.value}&from=${dateFrom.value}&to=${dateTo.value}`, '_blank');
}

const EXPORT_PAGE = 100;
const EXPORT_LIMIT = 5000;
const exporting = ref(false);
// 结构类型而非 InstanceType<typeof ProTable>——SFC 泛型组件不满足构造器约束
const tableRef = ref<{ getVisibleColumns: () => ProColumn[] } | null>(null);
const NUM_KEYS = new Set(['qty', 'price', 'receivable', 'writeOff', 'received', 'amount', 'balance']);
const HEAD_MAP: Record<string, string> = {
  date: '业务日期', refNo: '单据编号', kindLabel: '单据类型', productName: '商品',
  spec: '规格', unitName: '单位', qty: '数量', price: '单价', receivable: '应收金额',
  writeOff: '优惠金额', received: '实收金额', amount: '欠款金额', balance: '累计余额',
};

function exportRow(row: FlatRow, key: string): string | number {
  if (NUM_KEYS.has(key)) return Number(row[key] ?? 0);
  return String(row[key] ?? '');
}

async function onExport() {
  if (customerId.value == null) {
    toastWarning('请先选择客户');
    return;
  }
  if (exporting.value) return;
  exporting.value = true;
  try {
    const base = { customerId: customerId.value, dateFrom: dateFrom.value, dateTo: dateTo.value, includeItems: includeItems.value };
    const first = await fundApi.customerStatement({ ...base, page: 1, pageSize: EXPORT_PAGE });
    if (first.total === 0) {
      toastWarning('当前期间没有对账数据');
      return;
    }
    if (first.total > EXPORT_LIMIT) {
      toastWarning(`命中 ${first.total} 笔，超出导出上限 ${EXPORT_LIMIT}——请收窄期间`);
      return;
    }
    const all: FundStatementRow[] = [...first.rows];
    for (let p = 2; p <= Math.ceil(first.total / EXPORT_PAGE); p++) {
      all.push(...(await fundApi.customerStatement({ ...base, page: p, pageSize: EXPORT_PAGE })).rows);
    }
    // 导出与页面同款平铺（期初首行 + 单据行 + 显示明细的商品行）
    const flat: FlatRow[] = [{ __key: 'opening', rowType: 'opening', kindLabel: KIND_LABEL.opening, balance: first.openingBalance }];
    for (const r of all) {
      flat.push({ __key: `${r.kind}-${r.refId}`, rowType: 'doc', date: r.date, refNo: r.refNo, kindLabel: KIND_LABEL[r.kind], receivable: r.receivable, writeOff: r.writeOff, received: r.received, amount: r.amount, balance: r.balance });
      (r.items ?? []).forEach((it, i) => {
        flat.push({ __key: `${r.kind}-${r.refId}-i${i}`, rowType: 'item', productName: `└ ${it.productName}`, spec: it.spec, unitName: it.unitName, qty: it.qty, price: it.price, amount: it.amount });
      });
    }
    const cols = Object.keys(HEAD_MAP);
    const aoa: (string | number)[][] = [cols.map((k) => HEAD_MAP[k])];
    for (const row of flat) aoa.push(cols.map((k) => exportRow(row, k)));
    aoa.push(cols.map((k) => {
      if (k === 'balance') return Number(first.closingBalance);
      if (k === 'amount') return Number(first.closingBalance) - Number(first.openingBalance);
      return k === 'date' ? `合计（期末 ${first.closingBalance}）` : '';
    }));
    downloadFundXlsx(aoa, `客户对账单_${first.customerName}_${dateFrom.value}~${dateTo.value}.xlsx`);
    toastSuccess(`已导出 ${first.total} 笔`);
  } finally {
    exporting.value = false;
  }
}
</script>

<template>
  <list-shell>
    <template #filter>
      <div class="flex flex-wrap items-center gap-3">
        <field-row
          label="对账期间"
          class="text-muted"
        >
          <span class="inline-flex items-center gap-2">
            <n-button
              size="small"
              :type="pill === 'month' ? 'primary' : 'default'"
              secondary
              @click="pickRange('month')"
            >
              本月
            </n-button>
            <n-button
              size="small"
              :type="pill === 'last' ? 'primary' : 'default'"
              secondary
              @click="pickRange('last')"
            >
              上月
            </n-button>
            <n-date-picker
              :value="dateFrom ? dayjs(dateFrom).valueOf() : null"
              type="date"
              size="small"
              :clearable="false"
              style="width: 130px"
              @update:value="(v: number) => onFrom(dayjs(v).format('YYYY-MM-DD'))"
            />
            <span class="text-muted">~</span>
            <n-date-picker
              :value="dateTo ? dayjs(dateTo).valueOf() : null"
              type="date"
              size="small"
              :clearable="false"
              style="width: 130px"
              @update:value="(v: number) => onTo(dayjs(v).format('YYYY-MM-DD'))"
            />
          </span>
        </field-row>
        <field-row
          label="客户名称"
          class="text-muted"
        >
          <span class="inline-block w-[190px]">
            <customer-select
              :value="customerId"
              include-disabled
              placeholder="请选择客户"
              @update:value="onCustomer"
            />
          </span>
        </field-row>
        <n-checkbox
          :checked="includeItems"
          @update:checked="onIncludeItems"
        >
          显示明细
        </n-checkbox>
      </div>
    </template>
    <template #toolbar>
      <n-button
        v-if="canManage"
        type="primary"
        :disabled="customerId == null"
        @click="openPayment"
      >
        <template #icon>
          <ui-icon
            name="dollar"
            :size="14"
          />
        </template>
        收款
      </n-button>
      <n-button
        secondary
        :disabled="customerId == null"
        @click="openPrint"
      >
        <template #icon>
          <ui-icon
            name="printer"
            :size="14"
          />
        </template>
        打印 / 导出 PDF
      </n-button>
      <n-button
        secondary
        :loading="exporting"
        :disabled="customerId == null"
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
      <n-button
        :disabled="customerId == null"
        @click="() => refetchList()"
      >
        <template #icon>
          <ui-icon
            name="refresh"
            :size="14"
          />
        </template>
      </n-button>
    </template>

    <div
      v-if="customerId == null"
      class="px-1 pb-2 text-sm text-muted"
    >
      请先选择客户，查其对账单（赊账往来；现结单当场两清不进对账单）
    </div>

    <pro-table
      ref="tableRef"
      v-model:page="page"
      v-model:page-size="pageSize"
      row-key="__key"
      persistence-key="customer.statement"
      caption="客户对账单"
      remote
      :columns="listColumns"
      :data="flatRows"
      :loading="listFetching"
      :pagination="{ mode: 'remote', total: statementData?.total ?? 0 }"
      :summary="[
        { label: '期初余额', value: statementData?.openingBalance ?? '0.00' },
        { label: '本期赊账', value: '+' + (statementData?.totalSale ?? '0.00') },
        { label: '本期退货', value: negSeg(statementData?.totalReturn) },
        { label: '本期收款', value: negSeg(statementData?.totalPay) },
        { label: '本期优惠', value: negSeg(statementData?.totalWriteOff) },
        { label: '期末余额', value: statementData?.closingBalance ?? '0.00' },
      ]"
      summary-label="合计"
    >
      <template #amount="{ row }">
        <span
          class="tabular-nums"
          :class="signedCls((row as FlatRow).amount)"
        >
          {{ (row as FlatRow).amount }}
        </span>
      </template>
      <template #balance="{ row }">
        <span
          class="tabular-nums"
          :class="Number((row as FlatRow).balance ?? 0) > 0 ? 'text-error font-medium' : 'text-primary'"
        >
          {{ (row as FlatRow).balance }}
        </span>
      </template>
    </pro-table>

    <fund-payment-modal
      v-model:show="paymentModalShow"
      :customer-id="customerId"
      :customer-name="statementData?.customerName ?? null"
      @saved="() => {
        queryClient.invalidateQueries({ queryKey: ['fund'] });
        queryClient.invalidateQueries({ queryKey: ['partner', 'customer'] });
      }"
    />
  </list-shell>
</template>
