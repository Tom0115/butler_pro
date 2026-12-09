import {
  ERR,
  isValidCalendarDay,
  PRODUCT_STATUS,
  SALE_DOC_STATUS,
  SETTLEMENT,
  type ProductStatus,
  type SaleDocStatus,
  type Settlement,
} from '@butler/api-contracts';
import { exactMoney, exactQuantity } from '@butler/money-kernel';
import { Prisma } from '../../generated/prisma-client/client.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { canonicalDbIds } from '../../common/utils/wire-id.js';
import { assertCustomerEnabled, lockCustomerRow } from '../customer/customer-lock.js';
import { lockProductsForEdit } from '../product/item/product-lock.js';
import {
  SALE_ORDER_NOT_FOUND,
  SALE_RETURN_NOT_FOUND,
  type SaleGuardError,
} from './sale-guard.js';

export type SaleLockTx = Pick<Prisma.TransactionClient, '$queryRaw'>;

export type LockedSaleOrder = {
  id: bigint;
  orderNo: string;
  status: SaleDocStatus;
  version: number;
  customerId: bigint | null;
  settlement: Settlement;
  totalAmount: string;
  discountAmount: string;
  saleDate: string;
  remark: string | null;
};

export type LockedSaleReturnOrder = {
  id: bigint;
  returnNo: string;
  status: SaleDocStatus;
  version: number;
  customerId: bigint | null;
  settlement: Settlement;
  returnAmount: string;
  returnDate: string;
  remark: string | null;
};

export type LockedSaleItem = {
  productId: bigint | null;
  qty: string;
};

export type SaleProductSnapshot = {
  id: bigint;
  code: string;
  name: string;
  spec: string | null;
  aliases: string | null;
  status: ProductStatus;
  brandName: string | null;
  unitName: string;
};

export type SaleCustomerLockTarget = {
  customerToValidate: bigint | null;
};

export type SaleProductLockTarget = {
  lockIds: readonly bigint[];
  snapshotIds?: readonly bigint[];
};

type RawSaleOrderRow = {
  id: bigint;
  orderNo: string;
  status: string;
  version: number;
  customerId: bigint | null;
  settlement: string;
  totalAmount: string;
  discountAmount: string;
  saleDate: string;
  remark: string | null;
};

type RawSaleReturnOrderRow = {
  id: bigint;
  returnNo: string;
  status: string;
  version: number;
  customerId: bigint | null;
  settlement: string;
  returnAmount: string;
  returnDate: string;
  remark: string | null;
};

type RawSaleItemRow = {
  productId: bigint | null;
  qty: string;
};

type RawProductSnapshotRow = {
  id: bigint;
  code: string;
  name: string;
  spec: string | null;
  aliases: string | null;
  status: string;
  brandName: string | null;
  unitName: string;
};

const SALE_DOC_STATUS_SET: ReadonlySet<string> = new Set(Object.values(SALE_DOC_STATUS));
const SETTLEMENT_SET: ReadonlySet<string> = new Set(Object.values(SETTLEMENT));
const PRODUCT_STATUS_SET: ReadonlySet<string> = new Set(Object.values(PRODUCT_STATUS));

function corruptLockField(field: string): never {
  throw new BizException(
    ERR.SYSTEM.DATA_CONFLICT,
    `单据锁读字段异常（${field}），请刷新后重试；持续出现请联系管理员`,
  );
}

function parseEnumValue<T extends string>(
  value: unknown,
  allowed: ReadonlySet<string>,
  field: string,
): T {
  if (typeof value === 'string' && allowed.has(value)) {
    return value as T;
  }
  corruptLockField(field);
}

function parseCalendarDay(value: unknown, field: string): string {
  if (typeof value === 'string' && isValidCalendarDay(value)) {
    return value;
  }
  corruptLockField(field);
}

function parseMoneyText(value: unknown, field: string): string {
  if (typeof value !== 'string') corruptLockField(field);
  try {
    return exactMoney(value);
  } catch {
    corruptLockField(field);
  }
}

function parseQuantityText(value: unknown, field: string): string {
  if (typeof value !== 'string') corruptLockField(field);
  try {
    return exactQuantity(value);
  } catch {
    corruptLockField(field);
  }
}

function parseLockedDoc<TRaw, TDoc>(
  rows: readonly TRaw[],
  notFound: SaleGuardError,
  map: (row: TRaw) => TDoc,
): TDoc {
  const row = rows[0];
  if (!row) {
    throw new BizException(notFound.code, notFound.message);
  }
  return map(row);
}

function toLockedSaleItem(row: RawSaleItemRow): LockedSaleItem {
  return {
    productId: row.productId,
    qty: parseQuantityText(row.qty, 'qty'),
  };
}

function toProductSnapshot(row: RawProductSnapshotRow): SaleProductSnapshot {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    spec: row.spec,
    aliases: row.aliases,
    status: parseEnumValue<ProductStatus>(row.status, PRODUCT_STATUS_SET, 'product.status'),
    brandName: row.brandName,
    unitName: row.unitName,
  };
}

async function queryProductSnapshots(
  tx: SaleLockTx,
  ids: readonly bigint[],
): Promise<Map<bigint, SaleProductSnapshot>> {
  const unique = canonicalDbIds(ids);
  if (unique.length === 0) return new Map();
  const rows = await tx.$queryRaw<RawProductSnapshotRow[]>`
    SELECT p.id, p.code, p.name, p.spec, p.aliases, p.status::text AS status,
           b.name AS "brandName", u.name AS "unitName"
    FROM products p
    LEFT JOIN brands b ON b.id = p.brand_id
    INNER JOIN units u ON u.id = p.unit_id
    WHERE p.id IN (${Prisma.join(unique)})
    ORDER BY p.id
  `;
  const snapshots = new Map<bigint, SaleProductSnapshot>();
  for (const row of rows) {
    snapshots.set(row.id, toProductSnapshot(row));
  }
  return snapshots;
}

export async function lockSaleOrderForWrite(
  tx: SaleLockTx,
  orderId: bigint,
): Promise<LockedSaleOrder> {
  const rows = await tx.$queryRaw<RawSaleOrderRow[]>`
    SELECT id, order_no AS "orderNo", status::text AS status, version,
           customer_id AS "customerId", settlement::text AS settlement,
           total_amount::text AS "totalAmount", discount_amount::text AS "discountAmount",
           to_char(sale_date, 'YYYY-MM-DD') AS "saleDate", remark
    FROM sales_orders
    WHERE id = ${orderId}
    FOR UPDATE
  `;
  return parseLockedDoc(rows, SALE_ORDER_NOT_FOUND, (r) => ({
    id: r.id,
    orderNo: r.orderNo,
    status: parseEnumValue<SaleDocStatus>(r.status, SALE_DOC_STATUS_SET, 'salesOrder.status'),
    version: r.version,
    customerId: r.customerId,
    settlement: parseEnumValue<Settlement>(r.settlement, SETTLEMENT_SET, 'salesOrder.settlement'),
    totalAmount: parseMoneyText(r.totalAmount, 'salesOrder.totalAmount'),
    discountAmount: parseMoneyText(r.discountAmount, 'salesOrder.discountAmount'),
    saleDate: parseCalendarDay(r.saleDate, 'salesOrder.saleDate'),
    remark: r.remark,
  }));
}

export async function lockSaleReturnOrderForWrite(
  tx: SaleLockTx,
  returnOrderId: bigint,
): Promise<LockedSaleReturnOrder> {
  const rows = await tx.$queryRaw<RawSaleReturnOrderRow[]>`
    SELECT id, return_no AS "returnNo", status::text AS status, version,
           customer_id AS "customerId", settlement::text AS settlement,
           return_amount::text AS "returnAmount",
           to_char(return_date, 'YYYY-MM-DD') AS "returnDate", remark
    FROM sale_return_orders
    WHERE id = ${returnOrderId}
    FOR UPDATE
  `;
  return parseLockedDoc(rows, SALE_RETURN_NOT_FOUND, (r) => ({
    id: r.id,
    returnNo: r.returnNo,
    status: parseEnumValue<SaleDocStatus>(r.status, SALE_DOC_STATUS_SET, 'saleReturn.status'),
    version: r.version,
    customerId: r.customerId,
    settlement: parseEnumValue<Settlement>(r.settlement, SETTLEMENT_SET, 'saleReturn.settlement'),
    returnAmount: parseMoneyText(r.returnAmount, 'saleReturn.returnAmount'),
    returnDate: parseCalendarDay(r.returnDate, 'saleReturn.returnDate'),
    remark: r.remark,
  }));
}

export async function lockSaleCustomerIfNeeded(
  tx: SaleLockTx,
  target: SaleCustomerLockTarget,
): Promise<void> {
  if (target.customerToValidate === null) return;
  const row = await lockCustomerRow(tx, target.customerToValidate);
  assertCustomerEnabled(row);
}

export async function loadSaleItems(tx: SaleLockTx, orderId: bigint): Promise<LockedSaleItem[]> {
  const rows = await tx.$queryRaw<RawSaleItemRow[]>`
    SELECT product_id AS "productId", qty::text AS qty
    FROM sales_order_items
    WHERE sales_order_id = ${orderId}
    ORDER BY product_id ASC NULLS LAST, id ASC
  `;
  return rows.map(toLockedSaleItem);
}

export async function loadSaleReturnItems(
  tx: SaleLockTx,
  returnOrderId: bigint,
): Promise<LockedSaleItem[]> {
  const rows = await tx.$queryRaw<RawSaleItemRow[]>`
    SELECT product_id AS "productId", qty::text AS qty
    FROM sale_return_items
    WHERE return_order_id = ${returnOrderId}
    ORDER BY product_id ASC NULLS LAST, id ASC
  `;
  return rows.map(toLockedSaleItem);
}

export function extractSaleItemProductIds(
  items: ReadonlyArray<{ productId: bigint | null }>,
): bigint[] {
  const ids: bigint[] = [];
  for (const item of items) {
    if (item.productId !== null) ids.push(item.productId);
  }
  return ids;
}

export async function lockSaleProducts(
  tx: SaleLockTx,
  productIds: readonly bigint[],
): Promise<void> {
  await lockProductsForEdit(tx, productIds);
}

export async function lockAndLoadSaleProducts(
  tx: SaleLockTx,
  target: SaleProductLockTarget,
): Promise<Map<bigint, SaleProductSnapshot>> {
  const snapshotIds = target.snapshotIds ?? target.lockIds;
  const idsToLock =
    target.snapshotIds === undefined ? target.lockIds : [...target.lockIds, ...target.snapshotIds];
  if (idsToLock.length === 0) return new Map();
  await lockProductsForEdit(tx, idsToLock);
  if (snapshotIds.length === 0) return new Map();
  return queryProductSnapshots(tx, snapshotIds);
}
