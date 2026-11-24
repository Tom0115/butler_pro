import { SETTLEMENT, type Settlement } from '@butler/api-contracts';
import { computed, reactive, ref, watch } from 'vue';
import type { ComputedRef, Ref } from 'vue';
import dayjs from 'dayjs';
import { toastSuccess, toastWarning } from '@/api/toast';
import { money } from '@/utils/format';
import {
  cmpMoney,
  invoiceReference,
  lineAmountText,
  modText,
  moneyText,
  subText,
  taxText,
} from '@/utils/money';
import { isEffectiveLine, normTax, type PosLine } from '../line/use-sale-lines';

interface PayForm {
  customerId?: string | null;
  discountAmount?: string | null;
}

type RoundOffTier = 'jiao' | 'yuan';

const ROUND_OFF_LABELS: Record<RoundOffTier, string> = { jiao: '抹到角', yuan: '抹到元' };

export interface PosCheckoutContext {
  lines: Ref<PosLine[]>;
  filled: ComputedRef<PosLine[]>;
  grossPreview: ComputedRef<string>;
  totalPreview: ComputedRef<string>;
  qtyTotalPreview: ComputedRef<string>;
  taxTotalPreview: ComputedRef<string>;
  effectiveCount: ComputedRef<number>;
  batchSetDiscountRate: (raw: string) => string | null;
  batchSetTaxRate: (raw: string) => string | null;
}

/**
 * 销售开单的结算域：客户/优惠/结算方式/日期/备注、开票列开关、整单优惠与抹零、
 * 开票参考拆分。行引擎由 useSaleLines 注入，本模块不持有明细。
 */
export function usePosCheckout(ctx: PosCheckoutContext) {
  const { lines, filled, grossPreview, totalPreview, qtyTotalPreview, taxTotalPreview, effectiveCount } =
    ctx;

  const pay = reactive<PayForm>({ customerId: null, discountAmount: null });
  const remark = ref('');
  const saleDate = ref(dayjs().format('YYYY-MM-DD'));
  const settlement = ref<Settlement>(SETTLEMENT.CASH);
  watch(
    () => pay.customerId,
    (v) => {
      if (v == null) settlement.value = SETTLEMENT.CASH;
    },
  );

  // ---------------- 开票列开关 ----------------
  const taxVisible = ref(false);
  const taxedLineCount = computed(
    () => lines.value.filter((l) => isEffectiveLine(l) && cmpMoney(normTax(l.taxRate), '0') > 0).length,
  );
  function toggleTaxCols() {
    taxVisible.value = !taxVisible.value;
  }
  function onCloseTaxConfirm() {
    taxVisible.value = false;
    ctx.batchSetTaxRate('0');
  }

  // ---------------- 批量涂刷 ----------------
  function applyBatchDiscount(raw: string): string | null {
    const applied = ctx.batchSetDiscountRate(raw);
    if (applied == null) {
      toastWarning('请输入折扣率（0.01–100，如 75 = 七五折）');
      return null;
    }
    toastSuccess(`折扣率已设为 ${applied}%（${effectiveCount.value} 行）`);
    return applied;
  }

  function applyBatchTax(raw: string): string | null {
    const applied = ctx.batchSetTaxRate(raw);
    if (applied == null) {
      toastWarning('请输入税率（0–100，如 13）');
      return null;
    }
    toastSuccess(`税率已设为 ${applied}%（${effectiveCount.value} 行）`);
    return applied;
  }

  // ---------------- 合计条 ----------------
  const totals = computed(() => [
    { label: '数量', value: String(Number(qtyTotalPreview.value)) },
    { label: '金额', value: money(totalPreview.value) },
    { label: '税额', value: money(taxTotalPreview.value) },
  ]);

  // ---------------- 整单优惠与抹零 ----------------
  const discountValue = computed(() => {
    const raw = pay.discountAmount;
    if (raw == null || cmpMoney(raw, '0') <= 0) return '0.00';
    return cmpMoney(raw, grossPreview.value) > 0
      ? moneyText(grossPreview.value)
      : moneyText(raw);
  });
  const hasDiscount = computed(() => cmpMoney(discountValue.value, '0') > 0);
  const netTotal = computed(() => subText(grossPreview.value, discountValue.value));

  const invoiceRef = computed(() =>
    invoiceReference(
      filled.value.map((l) => ({
        amount: lineAmountText(l.unitPrice ?? '0', l.qty ?? '0'),
        taxAmount: taxText(lineAmountText(l.unitPrice ?? '0', l.qty ?? '0'), normTax(l.taxRate)),
        taxRate: normTax(l.taxRate),
      })),
      discountValue.value,
    ),
  );
  const hasTax = computed(() => cmpMoney(invoiceRef.value.tax, '0') > 0);

  const roundOffTier = ref<RoundOffTier>('yuan');

  function roundOffCut(tier: RoundOffTier): string {
    return modText(grossPreview.value, tier === 'jiao' ? '0.1' : '1');
  }
  function applyRoundOff(tier: RoundOffTier) {
    roundOffTier.value = tier;
    pay.discountAmount = roundOffCut(tier);
  }
  const roundOffOptions = computed(() =>
    (['jiao', 'yuan'] as const).map((tier) => {
      const cut = roundOffCut(tier);
      return {
        key: tier,
        label: `${ROUND_OFF_LABELS[tier]}  −${cut} → ${money(subText(grossPreview.value, cut))}`,
        disabled: cut === '0.00',
      };
    }),
  );
  const roundOffDisabled = computed(
    () =>
      cmpMoney(grossPreview.value, '0') <= 0 || roundOffOptions.value.every((o) => o.disabled),
  );
  function onRoundOffMain() {
    if (hasDiscount.value) {
      pay.discountAmount = null;
      return;
    }
    applyRoundOff(roundOffTier.value);
  }
  function onDiscountAmount(v: string) {
    pay.discountAmount = v === '' ? null : v;
  }

  return {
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
  };
}
