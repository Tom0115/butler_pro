
import type { Prisma } from '../../../generated/prisma-client/client.js';
import type { Settlement } from '@butler/api-contracts';
import { invoiceReference } from '@butler/money-kernel';
import { money, quantityWire, rate } from '../../../common/money/index.js';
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
    totalAmount: money(r.totalAmount).toWire(),
    taxTotal: money(r.taxTotal).toWire(),
    discountAmount: money(r.discountAmount).toWire(),

    invoiceStatus: r.invoiceType !== 'none' ? 'invoiced' : 'none',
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
      qty: quantityWire(i.qty),
      preDiscountUnitPrice: money(i.preDiscountUnitPrice).toWire(),
      finalUnitPrice: money(i.finalUnitPrice).toWire(),
      discountRate: money(i.discountRate).toWire(),
      lineAmount: money(i.lineAmount).toWire(),
      taxRate: money(i.taxRate).toWire(),
      taxAmount: money(i.taxAmount).toWire(),
      remark: i.remark,
    })),
  };
}

export function invoiceSummaryOf(
  items: Array<{
    amount: DecInput;
    taxAmount: DecInput;
    taxRate: { toNumber(): number } | number | string;
  }>,
  discountAmount: DecInput,
): { netAmount: string; taxAmount: string; amountWithTax: string } {
  const ref = invoiceReference(
    items.map((i) => ({
      netAmount: money(i.amount),
      taxAmount: money(i.taxAmount),
      taxRate: rate(
        typeof i.taxRate === 'number'
          ? i.taxRate
          : typeof i.taxRate === 'string'
            ? Number(i.taxRate)
            : i.taxRate.toNumber(),
      ),
    })),
    money(discountAmount),
  );
  return { netAmount: ref.net.toWire(), taxAmount: ref.tax.toWire(), amountWithTax: ref.gross.toWire() };
}
