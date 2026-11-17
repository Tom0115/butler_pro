import type { Prisma } from '../../../generated/prisma-client/client.js';
import { moneyText, qtyText } from '../../../common/utils/money.js';
import { formatDate, formatDateTime } from '../../../common/utils/date.js';
import { toWireId, toWireIdOrNull } from '../../../common/utils/wire-id.js';

export const returnInclude = {
  salesOrder: { select: { orderNo: true } },
  customer: { select: { name: true } },
  operator: { select: { name: true } },
  items: {
    include: {
      product: {
        select: {
          name: true,
          code: true,
          spec: true,
          brand: { select: { name: true } },
          unit: { select: { name: true } },
        },
      },
    },
    orderBy: { id: 'asc' as const },
  },
} satisfies Prisma.SaleReturnOrderInclude;

export type ReturnRow = Prisma.SaleReturnOrderGetPayload<{ include: typeof returnInclude }>;

export function saleReturnHeadDto(row: ReturnRow) {
  return {
    id: toWireId(row.id),
    returnNo: row.returnNo,
    salesOrderId: toWireIdOrNull(row.salesOrderId),
    salesOrderNo: row.salesOrder?.orderNo ?? null,
    customerId: toWireIdOrNull(row.customerId),
    customerName: row.customer?.name ?? null,
    status: row.status,
    settlement: row.settlement,
    returnAmount: moneyText(row.returnAmount),
    returnDate: formatDate(row.returnDate),
    remark: row.remark,
    operatorName: row.operator.name,
    createdAt: formatDateTime(row.createdAt),
    cancelReason: row.cancelReason,
    updatedAt: formatDateTime(row.updatedAt),
    version: row.version,
    canCancel: row.status === 'completed',
    canEdit: row.status === 'completed',
  };
}

export function saleReturnToDto(row: ReturnRow) {
  return {
    ...saleReturnHeadDto(row),
    items: row.items.map((i) => ({
      id: toWireId(i.id),
      productId: toWireIdOrNull(i.productId),
      productName: i.productName ?? i.product?.name ?? '',
      productCode: i.productCode ?? i.product?.code ?? null,
      brand: i.brandName ?? i.product?.brand?.name ?? null,
      spec: i.spec ?? i.product?.spec ?? null,
      unitName: i.unitName ?? i.product?.unit?.name ?? null,
      qty: qtyText(i.qty),
      unitPrice: moneyText(i.unitPrice),
      discountRate: Number(i.discountRate),
      amount: moneyText(i.amount),
      remark: i.remark,
      taxRate: Number(i.taxRate),
      taxAmount: moneyText(i.taxAmount),
    })),
  };
}