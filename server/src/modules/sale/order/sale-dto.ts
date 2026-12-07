
import type { Settlement } from '@butler/api-contracts';
import { exactMoney, exactQuantity, invoiceReference, exactRate } from '@butler/money-kernel';
import type { DecInput } from '@butler/money-kernel';
import { formatDate, formatDateTime } from '../../../common/utils/date.js';
import { toWireId, toWireIdOrNull } from '../../../common/utils/wire-id.js';
import { isCompletedSalesOrder } from '../sale-guard.js';

export type SaleHeadRow = {
  id: bigint;
  orderNo: string;
  customerId: bigint | null;
  customer: { name: string } | null;
  status: string;
  settlement: Settlement;
  totalAmount: DecInput;
  taxTotal: DecInput;
  discountAmount: DecInput;
  saleDate: Date;
  cancelReason: string | null;
  remark: string | null;
  creator: { name: string };
  createdAt: Date;
  updatedAt: Date;
  version: number;
};

export type SaleDetailItemRow = {
  id: bigint | number;
  productId: bigint | number | null;
  productName: string;
  unitName: string;
  spec: string | null;
  brandName: string | null;
  productCode: string | null;
  searchText: string;
  qty: string;
  preDiscountUnitPrice: string;
  finalUnitPrice: string;
  discountRate: string;
  lineAmount: string;
  taxRate: string;
  taxAmount: string;
  remark: string | null;
};

export type SaleDetailRow = SaleHeadRow & { items: SaleDetailItemRow[] };

export function saleHeadDto(r: SaleHeadRow) {
  return {
    id: toWireId(r.id),
    orderNo: r.orderNo,
    customerId: toWireIdOrNull(r.customerId),
    customerName: r.customer?.name ?? null,
    status: r.status,
    settlement: r.settlement,
    totalAmount: exactMoney(r.totalAmount),
    taxTotal: exactMoney(r.taxTotal),
    discountAmount: exactMoney(r.discountAmount),

    saleDate: formatDate(r.saleDate),
    cancelReason: r.cancelReason,
    remark: r.remark,
    creatorName: r.creator.name,
    createdAt: formatDateTime(r.createdAt),
    updatedAt: formatDateTime(r.updatedAt),

    version: r.version,
    canEdit: isCompletedSalesOrder(r.status),
    canCancel: isCompletedSalesOrder(r.status),
  };
}

export function saleToDto(row: SaleDetailRow) {
  return {
    ...saleHeadDto(row),
    items: row.items.map((i) => ({
      id: toWireId(i.id),
      productId: toWireIdOrNull(i.productId),

      productName: i.productName,
      code: i.productCode,
      brand: i.brandName,
      spec: i.spec,
      unitName: i.unitName,
      qty: exactQuantity(i.qty),
      preDiscountUnitPrice: exactMoney(i.preDiscountUnitPrice),
      finalUnitPrice: exactMoney(i.finalUnitPrice),
      discountRate: exactRate(i.discountRate),
      lineAmount: exactMoney(i.lineAmount),
      taxRate: exactRate(i.taxRate),
      taxAmount: exactMoney(i.taxAmount),
      remark: i.remark,
    })),
  };
}

export function invoiceSummaryOf(
  items: Array<{
    amount: DecInput;
    taxAmount: DecInput;
    taxRate: string;
  }>,
  discountAmount: DecInput,
): { netAmount: string; taxAmount: string; amountWithTax: string } {
  const ref = invoiceReference(
    items.map((i) => ({
      netAmount: i.amount,
      taxAmount: i.taxAmount,
      taxRate: i.taxRate,
    })),
    discountAmount,
  );
  return { netAmount: ref.net, taxAmount: ref.tax, amountWithTax: ref.gross };
}
