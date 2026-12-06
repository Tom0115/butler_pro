import { SALE_RETURN_STATUS } from '@butler/api-contracts';
import type { Settlement } from '@butler/api-contracts';
import { exactMoney, exactQuantity, exactRate } from '@butler/money-kernel';
import { formatDate, formatDateTime } from '../../../common/utils/date.js';
import { toWireId, toWireIdOrNull } from '../../../common/utils/wire-id.js';

export type SaleReturnItemRow = {
  id: bigint | number;
  productId: bigint | number | null;
  productName: string;
  productCode: string | null;
  brandName: string | null;
  spec: string | null;
  unitName: string;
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

export type SaleReturnHeadRow = {
  id: bigint;
  returnNo: string;
  salesOrderId: bigint | null;
  salesOrderNo: string | null;
  customerId: bigint | null;
  customerName: string | null;
  status: string;
  settlement: Settlement;
  returnAmount: string;
  returnDate: Date;
  remark: string | null;
  operatorName: string;
  createdAt: Date;
  updatedAt: Date;
  version: number;
  cancelReason: string | null;
};

export type SaleReturnDetailRow = SaleReturnHeadRow & { items: SaleReturnItemRow[] };

export function saleReturnHeadDto(row: SaleReturnHeadRow) {
  return {
    id: toWireId(row.id),
    returnNo: row.returnNo,
    salesOrderId: toWireIdOrNull(row.salesOrderId),
    salesOrderNo: row.salesOrderNo,
    customerId: toWireIdOrNull(row.customerId),
    customerName: row.customerName,
    status: row.status,
    settlement: row.settlement,
    returnAmount: exactMoney(row.returnAmount),
    returnDate: formatDate(row.returnDate),
    remark: row.remark,
    operatorName: row.operatorName,
    createdAt: formatDateTime(row.createdAt),
    cancelReason: row.cancelReason,
    updatedAt: formatDateTime(row.updatedAt),
    version: row.version,
    canCancel: row.status === SALE_RETURN_STATUS.COMPLETED,
    canEdit: row.status === SALE_RETURN_STATUS.COMPLETED,
  };
}

export function saleReturnToDto(row: SaleReturnDetailRow) {
  return {
    ...saleReturnHeadDto(row),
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
      remark: i.remark,
      taxRate: exactRate(i.taxRate),
      taxAmount: exactMoney(i.taxAmount),
    })),
  };
}
