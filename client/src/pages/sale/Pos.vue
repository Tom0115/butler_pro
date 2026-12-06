<script setup lang="ts">
import { ERR, SETTLEMENT, type Settlement } from '@butler/api-contracts';
import DocShell from '@/components/shells/DocShell.vue';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import dayjs from 'dayjs';
import { salesApi } from '@/api/sales';
import { productApi } from '@/api/product';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProCellError } from '@/components/ui/pro-table';
import { toastError, toastSuccess, toastWarning, dialog } from '@/api/toast';
import type { RequestError } from '@/api/client';
import { registerTabGuard } from '@/composables/tab-guard';
import { clodopAvailable, printDeliveryViaClodop } from '@/utils/print/print';
import { formatDuplicateProductError, isEffectiveLine, saleCellMarks, saleItemsOf, useSaleLines } from './line/use-sale-lines';
import { posLineColumns } from './pos/pos-line-columns';
import { useSaleSuggests } from './line/sale-suggests';
import { orderBackfill } from './pos/use-order-source';
import BatchRateHeader from './line/BatchRateHeader.vue';
import PosHeader from './pos/PosHeader.vue';
import PosSettlement from './pos/PosSettlement.vue';
import PosActions from './pos/PosActions.vue';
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
  return typeof raw === 'string' && raw !== '' ? raw : null;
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

const queryClient = useQueryClient();
const continueAfterSave = ref(localStorage.getItem('butler-pos-continue-save') === '1');
watch(continueAfterSave, (v) => localStorage.setItem('butler-pos-continue-save', v ? '1' : '0'));
let printWindow: Window | null = null;

const submitMut = useMutation({
  mutationFn: (_vars: { print: boolean }) => {
    const body = {
      customerId: pay.customerId ?? null,
      saleDate: saleDate.value,
      remark: remark.value.trim() || null,
      discountAmount: discountValue.value,
      items: saleItemsOf(filled.value),
      settlement: pay.customerId == null ? SETTLEMENT.CASH : settlement.value,
    };
    return sourceMode.value === 'edit'
      ? salesApi.salesUpdate(
          { ...body, id: sourceId.value!, expectedVersion: expectedVersion.value! },
          { presentFailure: presentSubmitFailure },
        )
      : salesApi.salesCreate(body, { presentFailure: presentSubmitFailure });
  },
  onSuccess: (data, vars) => {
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
        });
      } else {
        gotoPrintWindow(`/sale/print/${data.id}`);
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
  settlement.value = SETTLEMENT.CASH;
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
    const productIds = [...new Set(fill.lines.map((line) => line.productId).filter((id): id is string => id != null))];
    if (productIds.length > 0) {
      void productApi.productPriceRefs({ productIds }).then(({ list }) => {
        const byId = new Map(list.map((item) => [item.productId, item]));
        for (const line of lines.value) {
          if (line.productId == null) continue;
          const priceRef = byId.get(line.productId);
          if (priceRef == null) continue;
          line.price = priceRef.salePrice;
          line.salePrice = priceRef.salePrice;
          line.purchasePrice = priceRef.purchasePrice;
        }
      }).catch(() => undefined);
    }
    pay.customerId = fill.customerId;
    pay.discountAmount = fill.discountAmount;
    remark.value = fill.remark;
    taxVisible.value = fill.taxVisible;
    settlement.value = d.settlement ?? SETTLEMENT.CASH;
    if (sourceMode.value === 'edit') {
      saleDate.value = d.saleDate;
      editOrderNo.value = d.orderNo;
      expectedVersion.value = d.version;
    }
  },
  { immediate: true },
);

function presentSubmitFailure(err: RequestError): boolean {
  const dupMsg = formatDuplicateProductError(err, lines.value, filled.value);
  if (dupMsg) {
    toastError(dupMsg);
    return true;
  }
  if (err.code !== ERR.SALE.ORDER_VERSION_CONFLICT) return false;
  const id = sourceId.value;
  if (id == null || sourceMode.value !== 'edit') return false;
  dialog.warning({
    title: '这张单据刚被其他人改过',
    content:
      '为避免覆盖他人的改动，本次修改没有保存。你可以保留当前填写的内容、用最新版本号重新保存；也可以放弃本次修改、重新加载最新单据。',
    positiveText: '保留我的修改',
    negativeText: '重新加载最新数据',
    onPositiveClick: async () => {
      try {
        const latest = await salesApi.salesDetail({ id });
        expectedVersion.value = latest.version;
        toastWarning('已取到最新版本号，请再点一次保存');
      } catch {
        toastWarning('没能取到最新版本，本次修改仍未保存，请刷新页面后重试');
      }
    },
    onNegativeClick: () => {
      loadedKey = '';
      cellErrors.value = {};
      void sourceQuery.refetch();
    },
  });
  return true;
}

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

function onCustomer(v: string | null) {
  pay.customerId = v;
}
function onSaleDate(v: string) {
  saleDate.value = v;
}
function onSettlement(v: Settlement) {
  settlement.value = v;
}
function onRemark(v: string) {
  remark.value = v;
}
function onContinueAfterSave(v: boolean) {
  continueAfterSave.value = v;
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
        :filled-count="filled.length"
        @update:continue-after-save="onContinueAfterSave"
        @clear="clearAll"
        @print="submitAndPrint"
        @save="submit"
      />
    </template>
  </doc-shell>
</template>