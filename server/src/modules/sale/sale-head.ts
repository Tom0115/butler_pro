import { SETTLEMENT, type Settlement } from '@butler/api-contracts';
import { equalsDecimal } from '@butler/money-kernel';
import { parseDate } from '../../common/utils/date.js';
import { toDbId } from '../../common/utils/wire-id.js';

const ZERO_DISCOUNT = '0.00';

export const SALE_ORDER_HEAD_FIELDS = [
  'customerId',
  'discountAmount',
  'saleDate',
  'settlement',
  'remark',
] as const;

export type SaleOrderHeadField = (typeof SALE_ORDER_HEAD_FIELDS)[number];

export type SaleDocHeadInput = {
  customerId?: string | null;
  settlement?: Settlement;
  remark?: string | null;
};

export type SaleDocHeadCurrent = {
  customerId: bigint | null;
  settlement: Settlement;
  remark: string | null;
};

export type ResolvedSaleDocHead = {
  customerId: bigint | null;
  customerToValidate: bigint | null;
  settlement: Settlement;
  remark: string | null;
};

export type SaleOrderHeadInput = SaleDocHeadInput & {
  discountAmount?: string;
  saleDate: string;
};

export type SaleOrderHeadSnapshot = SaleDocHeadCurrent & {
  discountAmount: string;
  saleDate: string;
};

export type PlannedSaleOrderHead = ResolvedSaleDocHead & {
  requestedDiscount: string;
  saleDate: string;
};

export type SaleOrderHeadTotals = {
  totalAmount: string;
  taxTotal: string;
  discount: string;
};

export type SaleOrderHeadWriteData = {
  customerId: bigint | null;
  settlement: Settlement;
  totalAmount: string;
  taxTotal: string;
  discountAmount: string;
  saleDate: Date;
  remark: string | null;
};

export type FinalizedSaleOrderHead = {
  writeData: SaleOrderHeadWriteData;
  changed: SaleOrderHeadField[];
};

function resolveCustomerId(
  requested: string | null | undefined,
  current: bigint | null,
): bigint | null {
  if (requested === undefined) return current;
  if (requested === null) return null;
  return toDbId(requested);
}

export function resolveSaleDocHead(
  input: SaleDocHeadInput,
  current: SaleDocHeadCurrent | null = null,
): ResolvedSaleDocHead {
  const currentCustomerId = current?.customerId ?? null;
  const customerId = resolveCustomerId(input.customerId, currentCustomerId);
  const customerToValidate =
    customerId !== null && customerId !== currentCustomerId ? customerId : null;
  const settlement =
    customerId === null
      ? SETTLEMENT.CASH
      : (input.settlement ?? current?.settlement ?? SETTLEMENT.CASH);
  const remark = input.remark === undefined ? (current?.remark ?? null) : input.remark;
  return { customerId, customerToValidate, settlement, remark };
}

export function planSaleOrderHead(
  input: SaleOrderHeadInput,
  current: SaleOrderHeadSnapshot | null = null,
): PlannedSaleOrderHead {
  const base = resolveSaleDocHead(input, current);
  return {
    ...base,
    requestedDiscount: input.discountAmount ?? current?.discountAmount ?? ZERO_DISCOUNT,
    saleDate: input.saleDate,
  };
}

function diffSaleOrderHead(
  planned: PlannedSaleOrderHead,
  finalDiscount: string,
  before: SaleOrderHeadSnapshot,
): SaleOrderHeadField[] {
  const changed: SaleOrderHeadField[] = [];
  if (planned.customerId !== before.customerId) changed.push('customerId');
  if (!equalsDecimal(finalDiscount, before.discountAmount)) changed.push('discountAmount');
  if (planned.saleDate !== before.saleDate) changed.push('saleDate');
  if (planned.settlement !== before.settlement) changed.push('settlement');
  if (planned.remark !== before.remark) changed.push('remark');
  return changed;
}

export function finalizeSaleOrderHead(
  planned: PlannedSaleOrderHead,
  totals: SaleOrderHeadTotals,
  before: SaleOrderHeadSnapshot | null = null,
): FinalizedSaleOrderHead {
  const writeData: SaleOrderHeadWriteData = {
    customerId: planned.customerId,
    settlement: planned.settlement,
    totalAmount: totals.totalAmount,
    taxTotal: totals.taxTotal,
    discountAmount: totals.discount,
    saleDate: parseDate(planned.saleDate),
    remark: planned.remark,
  };
  const changed = before === null ? [] : diffSaleOrderHead(planned, totals.discount, before);
  return { writeData, changed };
}
