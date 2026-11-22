
import type { Prisma } from '../../../generated/prisma-client/client.js';
import { SALES_INVOICE_STATUSES, type Settlement } from '@butler/api-contracts';
import { exactMoney, exactQuantity, invoiceReference, exactRate } from '@butler/money-kernel';
import type { DecInput } from '@butler/money-kernel';
import { formatDate, formatDateTime } from '../../../common/utils/date.js';
import { toWireId, toWireIdOrNull } from '../../../common/utils/wire-id.js';
import { isCompletedSalesOrder } from './sale-status.js';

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
  invoiceType: string;
  saleDate: Date;
  completedAt: Date | null;
  cancelReason: string | null;
  remark: string | null;
  creator: { name: string };
  createdAt: Date;
  updatedAt: Date;
  version: number;
};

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

    invoiceStatus: r.invoiceType !== 'none' ? SALES_INVOICE_STATUSES.INVOICED : SALES_INVOICE_STATUSES.NONE,
    saleDate: formatDate(r.saleDate),
    completedAt: r.completedAt ? formatDateTime(r.completedAt) : null,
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

export type SaleDetailRow = Prisma.SalesOrderGetPayload<{
  include: {
    customer: { select: { name: true } };
    creator: { select: { name: true } };
    items: {
      include: {
        product: {
          include: { unit: { select: { name: true } }, brand: { select: { name: true } } };
        };
      };
    };
  };
}>;

export function saleToDto(row: SaleDetailRow) {
  return {
    ...saleHeadDto(row),
    items: row.items.map((i) => ({
      id: toWireId(i.id),
      productId: toWireIdOrNull(i.productId),

      productName: i.productName ?? '',
      productCode: i.productCode,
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
    taxRate: { toString(): string } | string;
  }>,
  discountAmount: DecInput,
): { netAmount: string; taxAmount: string; amountWithTax: string } {
  const ref = invoiceReference(
    items.map((i) => ({
      netAmount: i.amount,
      taxAmount: i.taxAmount,
      taxRate: typeof i.taxRate === 'string' ? i.taxRate : i.taxRate.toString(),
    })),
    discountAmount,
  );
  return { netAmount: ref.net, taxAmount: ref.tax, amountWithTax: ref.gross };
}
