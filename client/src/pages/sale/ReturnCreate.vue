<script setup lang="ts">
import DocShell from '@/components/shells/DocShell.vue';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProCellError, ProSuggest } from '@/components/ui/pro-table';
import { productSuggest } from '@/components/domain/product-suggest';
import { usePermission } from '@/composables/use-permission';
import { toastSuccess, toastWarning } from '@/api/toast';
import { money } from '@/utils/format';
import { cmpMoney } from '@/utils/money';
import type { ProductDto } from '@butler/api-contracts';
import BatchRateHeader from './line/BatchRateHeader.vue';
import { tradePriceSuggest, tradeTaxSuggest, useTradeLastPriceQuery } from './line/sale-suggests';
import ReturnCreateHeader from './return/ReturnCreateHeader.vue';
import ReturnCreateFooter from './return/ReturnCreateFooter.vue';
import ReturnCreateActions from './return/ReturnCreateActions.vue';
import { returnLineColumns } from './return/return-line-columns';
import { useReturnCreate } from './return/use-return-create';
import {
  makeReturnLine,
  onReturnBaseChange,
  onReturnUnitPriceChange,
  useReturnLines,
  type ReturnLine,
} from './return/use-return-lines';

defineOptions({ name: 'SaleReturnCreate' });

// ---------------- 行状态与列 ----------------
const {
  lines,
  filled,
  effectiveCount,
  qtyTotalPreview,
  amountTotalPreview,
  taxTotalPreview,
  refundTotalPreview,
  insertLine,
  copyLineAbove,
  removeLine,
  resetLines,
  batchSetDiscountRate,
  batchSetTaxRate,
} = useReturnLines();

const lineTableRef = ref<{ focusCell: (row: number, key: string) => void } | null>(null);
const cellErrors = ref<Record<string, string>>({});
const proCellErrors = computed<ProCellError[]>(() =>
  Object.entries(cellErrors.value).map(([k, message]) => {
    const [row, key] = k.split(':');
    return { row: Number(row), key: key!, message };
  }),
);

// ---------------- 单据头 / 原单装载 / 提交 ----------------
const {
  salesOrderId,
  customerId,
  settlement,
  remark,
  returnDate,
  orderOptions,
  orderSearching,
  sourceMode,
  editTarget,
  submitting,
  searchOrders,
  onOrderSelect,
  onOrderClear,
  submit,
  submitAndPrint,
  clearAll,
} = useReturnCreate({ lines, filled, resetLines, cellErrors, lineTableRef });

// ---------------- 商品候选与价格参考 ----------------
const baseSuggest = productSuggest({ price: 'salePrice' });
const nameSuggest: ProSuggest = {
  ...baseSuggest,
  onPick: (p, row, index) => {
    baseSuggest.onPick?.(p, row, index);
    const line = row as ReturnLine;
    if (line.price != null && line.price !== '') {
      line.listPrice = line.price;
      onReturnBaseChange(line);
    }
    line.purchasePrice = (p as ProductDto).purchasePrice ?? null;
    if (index === lines.value.length - 1) lines.value.push(makeReturnLine());
  },
};

const taxRateSuggest = tradeTaxSuggest();
const canSeeCost = usePermission().has('product.cost');
const { lastPriceList } = useTradeLastPriceQuery({
  customerId: () => customerId.value,
  lines: () => lines.value,
});
const priceSuggest = tradePriceSuggest({
  lines: () => lines.value,
  customerId: () => customerId.value,
  lastPriceList: () => lastPriceList.value,
  canSeeCost,
  emptyText: '无价格参考（自定义行）',
  onBaseChange: (row) => onReturnBaseChange(row as ReturnLine),
});

const columns = returnLineColumns({
  suggest: nameSuggest,
  taxRateSuggest,
  priceSuggest,
  onBaseChange: onReturnBaseChange,
  onUnitPriceChange: onReturnUnitPriceChange,
});

// ---------------- 批量涂刷 ----------------
function applyBatchDiscount(raw: string): number | null {
  const applied = batchSetDiscountRate(raw);
  if (applied == null) {
    toastWarning('请输入折扣率（0.01–100，如 75 = 七五折）');
    return null;
  }
  toastSuccess(`折扣率已设为 ${applied}%（${effectiveCount.value} 行）`);
  return applied;
}

function applyBatchTax(raw: string): number | null {
  const applied = batchSetTaxRate(raw);
  if (applied == null) {
    toastWarning('请输入税率（0–100，如 13）');
    return null;
  }
  toastSuccess(`税率已设为 ${applied}%（${effectiveCount.value} 行）`);
  return applied;
}

// ---------------- 合计 ----------------
const hasTax = computed(() => cmpMoney(taxTotalPreview.value, '0') > 0);
const totals = computed(() => [
  { label: '数量', value: String(Number(qtyTotalPreview.value)) },
  { label: '金额', value: money(amountTotalPreview.value) },
  { label: '税额', value: money(taxTotalPreview.value) },
]);
</script>

<template>
  <doc-shell>
    <template #header>
      <return-create-header
        v-model:sales-order-id="salesOrderId"
        v-model:customer-id="customerId"
        v-model:return-date="returnDate"
        :settlement="settlement"
        :source-mode="sourceMode"
        :edit-target="editTarget"
        :order-options="orderOptions"
        :order-searching="orderSearching"
        @search="searchOrders"
        @select="onOrderSelect"
        @clear="onOrderClear"
      />
    </template>
    <pro-table
      ref="lineTableRef"
      mode="entry"
      caption="退货明细"
      persistence-key="sale-return-create"
      :columns="columns"
      :data="lines"
      :cell-errors="proCellErrors"
      :summary="totals"
      summary-label="合计"
      @insert-row="insertLine"
      @copy-row-above="copyLineAbove"
      @delete-row="removeLine"
    >
      <template #header-discountRate>
        <batch-rate-header
          label="批量设置折扣率"
          placeholder="如 75 = 七五折"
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
      <return-create-footer
        v-model:remark="remark"
        :refund-total-preview="refundTotalPreview"
        :amount-total-preview="amountTotalPreview"
        :tax-total-preview="taxTotalPreview"
        :has-tax="hasTax"
      />
    </template>
    <template #actions>
      <return-create-actions
        :source-mode="sourceMode"
        :submitting="submitting"
        :filled-count="filled.length"
        @clear="clearAll"
        @print="submitAndPrint"
        @save="submit"
      />
    </template>
  </doc-shell>
</template>
