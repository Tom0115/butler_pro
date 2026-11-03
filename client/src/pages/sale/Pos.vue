<script setup lang="ts">
import DocShell from '@/components/shells/DocShell.vue';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import dayjs from 'dayjs';
import { salesApi } from '@/api/sales';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProCellError } from '@/components/ui/pro-table';
import { toastSuccess, toastWarning, dialog } from '@/api/toast';
import { registerTabGuard } from '@/composables/tab-guard';
import type { SaleHoldDetailDto } from '@butler/api-contracts';
import { clodopAvailable, printDeliveryViaClodop } from '@/utils/print/print';
import { markSalePrinted } from '@/utils/print/mark-printed';
import { newSubmitIntent, type SubmitIntent } from '@/api/idempotency';
import { isEffectiveLine, normTax, saleCellMarks, saleItemsOf, useSaleLines } from './line/use-sale-lines';
import { posLineColumns } from './pos/pos-line-columns';
import { useSaleSuggests } from './line/sale-suggests';
import { orderBackfill } from './pos/use-order-source';
import BatchRateHeader from './line/BatchRateHeader.vue';
import PosHeader from './pos/PosHeader.vue';
import PosSettlement from './pos/PosSettlement.vue';
import PosActions from './pos/PosActions.vue';
import PosHoldDrawer from './pos/PosHoldDrawer.vue';
import { usePosCheckout } from './pos/use-pos-checkout';

defineOptions({ name: 'SalePos' });

// ---------------- 三模式（2026-10-08 定稿：单据工作台）----------------
type PosMode = 'new' | 'copy' | 'edit';
const router = useRouter();
const route = useRoute();
const sourceMode = computed<PosMode>(() => {
  if (route.query.edit != null) return 'edit';
  if (route.query.copyFrom != null) return 'copy';
  return 'new';
});
const sourceId = computed(() => {
  const raw = route.query.edit ?? route.query.copyFrom;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
});
const editOrderNo = ref<string | null>(null);
const expectedVersion = ref<number | null>(null);
const sourceKey = computed(() =>
  sourceMode.value === 'new' ? 'new' : `${sourceMode.value}:${sourceId.value}`,
);
let loadedKey = '';

const lineTableRef = ref<{ focusCell: (row: number, key: string) => void } | null>(null);
const cellErrors = ref<Record<string, string>>({});
const proCellErrors = computed<ProCellError[]>(() =>
  Object.entries(cellErrors.value).map(([k, message]) => {
    const [row, key] = k.split(':');
    return { row: Number(row), key: key!, message };
  }),
);

const {
  lines,
  filled,
  effectiveCount,
  totalPreview,
  qtyTotalPreview,
  taxTotalPreview,
  grossPreview,
  onBaseChange,
  onUnitPriceChange,
  onPicked,
  insertLine,
  copyLineAbove,
  removeLine,
  resetLines,
  loadHoldLines,
  batchSetDiscountRate,
  batchSetTaxRate,
} = useSaleLines();

const {
  pay,
  remark,
  saleDate,
  settlement,
  taxVisible,
  taxedLineCount,
  toggleTaxCols,
  onCloseTaxConfirm,
  applyBatchDiscount,
  applyBatchTax,
  totals,
  discountValue,
  hasDiscount,
  netTotal,
  invoiceRef,
  hasTax,
  roundOffOptions,
  roundOffDisabled,
  onRoundOffMain,
  applyRoundOff,
  onDiscountAmount,
} = usePosCheckout({
  lines,
  filled,
  grossPreview,
  totalPreview,
  qtyTotalPreview,
  taxTotalPreview,
  effectiveCount,
  batchSetDiscountRate,
  batchSetTaxRate,
});

// 候选三件套（商品/单价格/税率）：依赖注入本页状态——行数组、客户、行联动
const { nameSuggest, priceSuggest, taxRateSuggest } = useSaleSuggests({
  lines: () => lines.value,
  customerId: () => pay.customerId ?? null,
  onPicked,
  onBaseChange,
});

const allColumns = posLineColumns({
  suggest: nameSuggest,
  priceSuggest,
  taxRateSuggest,
  onBaseChange,
  onUnitPriceChange,
});

// 开票列开关：税率/税额两列成组进出表
const columns = computed(() =>
  taxVisible.value
    ? allColumns
    : allColumns.filter((c) => c.key !== 'taxRate' && c.key !== 'taxAmount'),
);

// ---------------- 挂单（共享暂存池）----------------
const holdDrawer = ref(false);
const holdDetails = ref<SaleHoldDetailDto[]>([]);
const holdDetailsLoading = ref(false);
const holdSaving = ref(false);
const holdCount = ref(0);

const queryClient = useQueryClient();
const continueAfterSave = ref(localStorage.getItem('butler-pos-continue-save') === '1');
watch(continueAfterSave, (v) => localStorage.setItem('butler-pos-continue-save', v ? '1' : '0'));
let printWindow: Window | null = null;

// 幂等键（2026-10-21 审计加固）：一次"提交意图"一个键，失败重试沿用同一个，
// 成功后清空 —— 保证服务端只建一张单；下一次开单会拿到新键。
const submitIntent = ref<SubmitIntent | null>(null);

const submitMut = useMutation({
  mutationFn: (_vars: { print: boolean }) => {
    const body = {
      customerId: pay.customerId ?? null,
      saleDate: saleDate.value,
      remark: remark.value.trim() || null,
      discountAmount: discountValue.value,
      items: saleItemsOf(filled.value),
      settlement: pay.customerId == null ? 'cash' : settlement.value,
    };
    // 幂等键（2026-10-21 审计加固）：一次"提交意图"一个键，重试沿用同一个——
    // 服务端保证只建一张单。键在 mutationFn 内按需生成并缓存到本次意图变量，
    // 重试（同一次调用）不会换键。
    if (!submitIntent.value) submitIntent.value = newSubmitIntent('sale-create');
    return sourceMode.value === 'edit'
      ? salesApi.salesUpdate({ ...body, id: sourceId.value!, expectedVersion: expectedVersion.value! })
      : salesApi.salesCreate(body, { idempotencyKey: submitIntent.value.key });
  },
  onSuccess: (data, vars) => {
    // 提交成功：作废本次幂等意图（下一次开单必须用新键，否则会回放本次响应）
    submitIntent.value = null;
    void queryClient.invalidateQueries({ queryKey: ['sale'] });
    if (sourceMode.value === 'edit') {
      toastSuccess(`已保存修改（${data.orderNo}，库存已冲正重出）`);
      void router.push(`/sale/detail/${data.id}`);
      return;
    }
    const stayAndContinue = vars.print || continueAfterSave.value;
    resetScene();
    void queryClient.invalidateQueries({ queryKey: ['sale', 'last-price'] });
    if (vars.print) {
      if (clodopAvailable()) {
        closePrintWindow();
        void printDeliveryViaClodop(data.id).then((r) => {
          if (r === 'printed') {
            toastSuccess(`已发送打印（${data.orderNo}）`);
          } else {
            toastWarning('C-Lodop 打印失败，已打开打印页');
            gotoPrintWindow(`/sale/print/${data.id}`);
          }
          markSalePrinted(data.id);
        });
      } else {
        gotoPrintWindow(`/sale/print/${data.id}`);
        markSalePrinted(data.id);
      }
    } else if (stayAndContinue) {
      toastSuccess(`已出库（${data.orderNo}）`);
    } else {
      toastSuccess(`已出库（${data.orderNo}）`);
      void router.push(`/sale/detail/${data.id}`);
    }
  },
  onError: (err) => {
    closePrintWindow();
    const r = saleCellMarks(err, lines.value, filled.value);
    if (!r) return;
    cellErrors.value = r.marks;
    if (r.first) lineTableRef.value?.focusCell(r.first.row, r.first.key);
  },
});

const submitting = computed(() => submitMut.isPending.value);
const printMode = ref(false);

function resetScene() {
  resetLines();
  cellErrors.value = {};
  pay.customerId = null;
  pay.discountAmount = null;
  remark.value = '';
  saleDate.value = dayjs().format('YYYY-MM-DD');
  settlement.value = 'cash';
}

function hasDraft(): boolean {
  return (
    lines.value.some(isEffectiveLine) ||
    pay.customerId != null ||
    (pay.discountAmount != null && pay.discountAmount !== '' && pay.discountAmount !== '0') ||
    remark.value.trim() !== ''
  );
}

registerTabGuard('SalePos', async () => {
  if (!hasDraft()) return true;
  return new Promise<boolean>((resolve) => {
    dialog.warning({
      title: '放弃当前开单现场？',
      content: '当前单据有未保存的内容，切换后将丢失。',
      positiveText: '放弃并切换',
      negativeText: '留在本页',
      onPositiveClick: () => resolve(true),
      onNegativeClick: () => resolve(false),
    });
  });
});

// ---------------- 既有单回填（copy/edit）----------------
const sourceQuery = useQuery({
  queryKey: ['sale', 'detail', sourceId],
  queryFn: () => salesApi.salesDetail({ id: sourceId.value! }),
  enabled: computed(() => sourceId.value != null),
});
const sourceLoading = computed(
  () => sourceId.value != null && sourceQuery.isFetching.value && loadedKey !== sourceKey.value,
);
watch(sourceKey, (k) => {
  if (route.name !== 'SalePos') return;
  if (k === loadedKey) return;
  loadedKey = '';
  resetScene();
  editOrderNo.value = null;
  expectedVersion.value = null;
});
watch(
  sourceQuery.data,
  (d) => {
    if (!d || loadedKey === sourceKey.value) return;
    loadedKey = sourceKey.value;
    const fill = orderBackfill(d);
    lines.value = fill.lines;
    pay.customerId = fill.customerId;
    pay.discountAmount = fill.discountAmount;
    remark.value = fill.remark;
    taxVisible.value = fill.taxVisible;
    settlement.value = d.settlement ?? 'cash';
    if (sourceMode.value === 'edit') {
      saleDate.value = d.saleDate;
      editOrderNo.value = d.orderNo;
      expectedVersion.value = d.version;
    }
  },
  { immediate: true },
);

function openPrintWindow() {
  printWindow = window.open('', '_blank');
}

function gotoPrintWindow(url: string) {
  if (printWindow && !printWindow.closed) {
    printWindow.location.href = url;
    printWindow = null;
    return;
  }
  if (!window.open(url, '_blank')) {
    toastWarning('打印页被浏览器拦截，请到销售单列表打印');
  }
}

function closePrintWindow() {
  if (printWindow && !printWindow.closed) printWindow.close();
  printWindow = null;
}

function assertSubmittable(): boolean {
  if (filled.value.length === 0) {
    toastWarning('请先录入商品');
    return false;
  }
  return true;
}

function submit() {
  if (!assertSubmittable()) return;
  printMode.value = false;
  submitMut.mutate({ print: false });
}

function submitAndPrint() {
  if (!assertSubmittable()) return;
  printMode.value = true;
  if (!clodopAvailable()) openPrintWindow();
  submitMut.mutate({ print: true });
}

function clearAll() {
  resetScene();
  nextTick(() => lineTableRef.value?.focusCell(0, 'name'));
}

function onCustomer(v: number | null) {
  pay.customerId = v;
}
function onSaleDate(v: string) {
  saleDate.value = v;
}
function onSettlement(v: 'cash' | 'credit') {
  settlement.value = v;
}
function onRemark(v: string) {
  remark.value = v;
}
function onContinueAfterSave(v: boolean) {
  continueAfterSave.value = v;
}

// ---------------- 挂单 ----------------
function holdItemsOf() {
  return filled.value.map((l) => ({
    productId: l.productId ?? null,
    name: l.name ?? null,
    code: l.code ?? null,
    brand: l.brand ?? null,
    spec: l.spec ?? null,
    unit: l.unit ?? null,
    listPrice: l.listPrice,
    salePrice: l.salePrice ?? null,
    purchasePrice: l.purchasePrice ?? null,
    qty: l.qty!,
    unitPrice: l.unitPrice!,
    discountRate: Number(l.discountRate),
    taxRate: normTax(l.taxRate),
    remark: l.remark ?? null,
  }));
}

async function refreshHolds() {
  try {
    const r = await salesApi.saleHoldList();
    holdCount.value = r.list.length;
  } catch {
    // 错误已由拦截器统一 toast
  }
}
void refreshHolds();

function onHoldButton() {
  if (filled.value.length > 0) void onHold();
  else void openHoldDrawer();
}

async function onHold() {
  if (holdSaving.value || filled.value.length === 0) return;
  holdSaving.value = true;
  try {
    await salesApi.saleHoldCreate({
      name: dayjs().format('MM-DD HH:mm'),
      customerId: pay.customerId ?? null,
      saleDate: saleDate.value,
      remark: remark.value.trim() || null,
      items: holdItemsOf(),
      discountAmount: discountValue.value,
      settlement: pay.customerId == null ? 'cash' : settlement.value,
    });
    toastSuccess('已挂单');
    resetScene();
    void refreshHolds();
  } catch {
    // 上限等错误已由拦截器统一 toast
  } finally {
    holdSaving.value = false;
  }
}

async function openHoldDrawer() {
  holdDrawer.value = true;
  holdDetailsLoading.value = true;
  try {
    const r = await salesApi.saleHoldList();
    holdDetails.value = r.list;
    holdCount.value = r.list.length;
  } catch {
    // 错误已由拦截器统一 toast
  } finally {
    holdDetailsLoading.value = false;
  }
}

async function onTakeHold(d: SaleHoldDetailDto) {
  const load = (taken: SaleHoldDetailDto) => {
    pay.customerId = taken.customerId;
    pay.discountAmount = taken.discountAmount === '0' ? null : taken.discountAmount;
    remark.value = taken.remark ?? '';
    saleDate.value = taken.saleDate;
    settlement.value = taken.customerId == null ? 'cash' : taken.settlement;
    cellErrors.value = {};
    loadHoldLines(taken.items);
    holdDrawer.value = false;
    holdDetails.value = holdDetails.value.filter((x) => x.id !== taken.id);
    holdCount.value = holdDetails.value.length;
  };
  if (hasDraft()) {
    dialog.warning({
      title: '取单',
      content: `取回「${d.name}」将替换当前未保存的开单内容`,
      positiveText: '替换并取单',
      negativeText: '取消',
      onPositiveClick: async () => {
        try {
          load(await salesApi.saleHoldTake({ id: d.id }));
        } catch {
          // 已被取单等错误由拦截器统一 toast
        }
      },
    });
  } else {
    try {
      load(await salesApi.saleHoldTake({ id: d.id }));
    } catch {
      // 已被取单等错误由拦截器统一 toast
    }
  }
}

async function onDeleteHold(id: number) {
  try {
    await salesApi.saleHoldDelete({ id });
    holdDetails.value = holdDetails.value.filter((d) => d.id !== id);
    holdCount.value = holdDetails.value.length;
    toastSuccess('挂单已删除');
  } catch {
    // 已被取单等错误由拦截器统一 toast
  }
}
</script>

<template>
  <doc-shell>
    <template #header>
      <pos-header
        :source-mode="sourceMode"
        :edit-order-no="editOrderNo"
        :customer-id="pay.customerId ?? null"
        :sale-date="saleDate"
        :tax-visible="taxVisible"
        :taxed-line-count="taxedLineCount"
        :net-total="netTotal"
        :tax-total-preview="taxTotalPreview"
        @update:customer-id="onCustomer"
        @update:sale-date="onSaleDate"
        @toggle-tax="toggleTaxCols"
        @close-tax-confirm="onCloseTaxConfirm"
      />
    </template>
    <div
      v-if="sourceLoading"
      class="flex justify-center py-[80px]"
    >
      <n-spin />
    </div>
    <pro-table
      v-else
      ref="lineTableRef"
      mode="entry"
      caption="销售明细"
      persistence-key="sale-pos"
      :columns="columns"
      :data="lines"
      :cell-errors="proCellErrors"
      :summary="totals"
      summary-label="合计"
      summary-note="以出库后为准"
      @insert-row="insertLine"
      @copy-row-above="copyLineAbove"
      @delete-row="removeLine"
    >
      <template #header-discountRate>
        <batch-rate-header
          label="批量设置折扣率"
          placeholder="如 25"
          :count="effectiveCount"
          :apply="applyBatchDiscount"
        />
      </template>
      <template #header-taxRate>
        <batch-rate-header
          label="批量设置税率"
          placeholder="如 13"
          :count="effectiveCount"
          :apply="applyBatchTax"
        />
      </template>
    </pro-table>
    <template #footer>
      <pos-settlement
        :gross-preview="grossPreview"
        :discount-amount="pay.discountAmount ?? null"
        :has-discount="hasDiscount"
        :discount-value="discountValue"
        :net-total="netTotal"
        :invoice-ref="invoiceRef"
        :has-tax="hasTax"
        :settlement="settlement"
        :can-credit="pay.customerId != null"
        :remark="remark"
        :round-off-options="roundOffOptions"
        :round-off-disabled="roundOffDisabled"
        @update:discount-amount="onDiscountAmount"
        @update:settlement="onSettlement"
        @update:remark="onRemark"
        @round-off-main="onRoundOffMain"
        @round-off="applyRoundOff"
      />
    </template>
    <template #actions>
      <pos-actions
        :source-mode="sourceMode"
        :submitting="submitting"
        :print-mode="printMode"
        :continue-after-save="continueAfterSave"
        :hold-count="holdCount"
        :hold-saving="holdSaving"
        :filled-count="filled.length"
        @update:continue-after-save="onContinueAfterSave"
        @hold="onHoldButton"
        @clear="clearAll"
        @print="submitAndPrint"
        @save="submit"
      />
    </template>
    <pos-hold-drawer
      v-model:show="holdDrawer"
      :details="holdDetails"
      :loading="holdDetailsLoading"
      :count="holdCount"
      @take="onTakeHold"
      @delete="onDeleteHold"
    />
  </doc-shell>
</template>
