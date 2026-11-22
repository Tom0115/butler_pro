import type { Prisma } from '../../../generated/prisma-client/client.js';
import { SALE_RETURN_STATUS } from '@butler/api-contracts';
import { exactMoney, exactQuantity, exactRate } from '@butler/money-kernel';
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
    returnAmount: exactMoney(row.returnAmount),
    returnDate: formatDate(row.returnDate),
    remark: row.remark,
    operatorName: row.operator.name,
    createdAt: formatDateTime(row.createdAt),
    cancelReason: row.cancelReason,
    updatedAt: formatDateTime(row.updatedAt),
    version: row.version,
    canCancel: row.status === SALE_RETURN_STATUS.COMPLETED,
    canEdit: row.status === SALE_RETURN_STATUS.COMPLETED,
  };
}

export function saleReturnToDto(row: ReturnRow) {
  return {
    ...saleReturnHeadDto(row),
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
      remark: i.remark,
      taxRate: exactRate(i.taxRate),
      taxAmount: exactMoney(i.taxAmount),
    })),
  };
}