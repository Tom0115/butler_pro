import { INVENTORY_BIZ_TYPE_NAMES } from '@butler/api-contracts';
import { exactQuantity, exactQuantityNullable } from '@butler/money-kernel';
import { formatDateTime } from '../../common/utils/date.js';
import { toWireId, toWireIdOrNull } from '../../common/utils/wire-id.js';
import { classifyStockWarning } from './inventory-plan.js';

export type StockListRawRow = {
  id: bigint | null;
  code: string | null;
  name: string | null;
  spec: string | null;
  status: string | null;
  minStock: string | null;
  maxStock: string | null;
  categoryName: string | null;
  brandName: string | null;
  unitName: string | null;
  qty: string | null;
  totalCount: bigint | number;
  totalQty: string | null;
};

export type StockRecordRawRow = {
  id: bigint | null;
  code: string | null;
  productName: string | null;
  spec: string | null;
  changeQty: string | null;
  afterQty: string | null;
  bizType: string | null;
  bizId: bigint | null;
  remark: string | null;
  operatorName: string | null;
  createdAt: Date | null;
  saleOrderNo: string | null;
  saleCustomerName: string | null;
  returnNo: string | null;
  returnCustomerName: string | null;
  totalCount: bigint | number;
};

export function toStockListRow(row: StockListRawRow & { id: bigint }) {
  const qty = exactQuantity(row.qty ?? '0');
  const minStock = exactQuantityNullable(row.minStock);
  const maxStock = exactQuantityNullable(row.maxStock);
  return {
    productId: toWireId(row.id),
    code: row.code!,
    productName: row.name!,
    spec: row.spec,
    brandName: row.brandName,
    categoryName: row.categoryName,
    unitName: row.unitName,
    status: row.status!,
    qty,
    minStock,
    maxStock,
    warningType: classifyStockWarning(qty, minStock, maxStock),
  };
}

export function toStockRecordRow(row: StockRecordRawRow & { id: bigint }) {
  return {
    id: toWireId(row.id),
    code: row.code!,
    productName: row.productName!,
    spec: row.spec,
    changeQty: exactQuantity(row.changeQty ?? '0'),
    afterQty: exactQuantity(row.afterQty ?? '0'),
    bizType: row.bizType!,
    bizTypeName: INVENTORY_BIZ_TYPE_NAMES[row.bizType as keyof typeof INVENTORY_BIZ_TYPE_NAMES] ?? row.bizType,
    bizId: toWireIdOrNull(row.bizId),
    orderNo: row.saleOrderNo ?? row.returnNo ?? null,
    customerName: row.saleCustomerName ?? row.returnCustomerName ?? null,
    remark: row.remark,
    operatorName: row.operatorName,
    createdAt: formatDateTime(row.createdAt!),
  };
}
