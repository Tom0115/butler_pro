import type { SaleDocStatus, Settlement } from '@butler/api-contracts';
import type { Prisma } from '../../generated/prisma-client/client.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { toDbId } from '../../common/utils/wire-id.js';
import { assertCustomerEnabled, lockCustomerRow } from '../customer/customer-lock.js';
import { lockProductsForEdit } from '../product/item/product-lock.js';
import { SALE_ORDER_NOT_FOUND, SALE_RETURN_NOT_FOUND } from './sale-guard.js';

export type LockedSaleOrder = {
  id: bigint;
  status: string;
  orderNo: string;
  customerId: bigint | null;
  settlement: Settlement;
  totalAmount: string;
  discountAmount: string;
  saleDate: string;
  remark: string | null;
  version: number;
};

export type LockedSaleReturnOrder = {
  id: bigint;
  returnNo: string;
  status: SaleDocStatus;
  version: number;
  customerId: bigint | null;
  settlement: Settlement;
  returnAmount: string;
  remark: string | null;
};

export type SaleProductSnapshot = {
  id: bigint;
  name: string;
  spec: string | null;
  code: string;
  aliases: string | null;
  status: string;
  brandName: string | null;
  unitName: string;
};

export async function lockSaleOrderForWrite(
  tx: Prisma.TransactionClient,
  id: string,
): Promise<LockedSaleOrder> {
  const rows = await tx.$queryRaw<
    Array<{
      id: bigint;
      status: string;
      order_no: string;
      customer_id: bigint | null;
      settlement: string;
      total_amount: string;
      discount_amount: string;
      sale_date: string;
      remark: string | null;
      version: number;
    }>
  >`
    SELECT id, status::text AS status, order_no, customer_id, settlement::text AS settlement,
           total_amount::text AS total_amount, discount_amount::text AS discount_amount,
           sale_date::text AS sale_date, remark, version
    FROM sales_orders WHERE id = ${toDbId(id)} FOR UPDATE
  `;
  if (rows.length === 0) throw new BizException(SALE_ORDER_NOT_FOUND.code, SALE_ORDER_NOT_FOUND.message);
  const r = rows[0];
  return {
    id: r.id,
    status: r.status,
    orderNo: r.order_no,
    customerId: r.customer_id,
    settlement: r.settlement as Settlement,
    totalAmount: r.total_amount,
    discountAmount: r.discount_amount,
    saleDate: r.sale_date,
    remark: r.remark,
    version: r.version,
  };
}

export function loadSaleItems(tx: Prisma.TransactionClient, orderId: bigint) {
  return tx.salesOrderItem.findMany({
    where: { salesOrderId: orderId },
    orderBy: { productId: 'asc' },
  });
}

export async function lockSaleReturnOrderForWrite(
  tx: Prisma.TransactionClient,
  id: string,
): Promise<LockedSaleReturnOrder> {
  const rows = await tx.$queryRaw<
    Array<{
      id: bigint;
      returnNo: string;
      status: SaleDocStatus;
      version: number;
      customerId: bigint | null;
      settlement: Settlement;
      returnAmount: string;
      remark: string | null;
    }>
  >`
    SELECT id, return_no AS "returnNo", status::text AS status, version,
           customer_id AS "customerId", settlement::text AS settlement,
           return_amount::text AS "returnAmount", remark
    FROM sale_return_orders WHERE id = ${toDbId(id)} FOR UPDATE
  `;
  if (rows.length === 0) {
    throw new BizException(SALE_RETURN_NOT_FOUND.code, SALE_RETURN_NOT_FOUND.message);
  }
  const r = rows[0];
  return {
    id: r.id,
    returnNo: r.returnNo,
    status: r.status,
    version: r.version,
    customerId: r.customerId,
    settlement: r.settlement,
    returnAmount: r.returnAmount,
    remark: r.remark,
  };
}

export function loadSaleReturnItems(tx: Prisma.TransactionClient, returnOrderId: bigint) {
  return tx.saleReturnItem.findMany({
    where: { returnOrderId },
    orderBy: { productId: 'asc' },
  });
}

export async function lockSaleCustomerIfNeeded(
  tx: Pick<Prisma.TransactionClient, '$queryRaw'>,
  customerId: bigint | null,
): Promise<void> {
  if (customerId === null) return;
  const row = await lockCustomerRow(tx, customerId);
  assertCustomerEnabled(row);
}

export async function lockSaleProducts(
  tx: Prisma.TransactionClient,
  ...groups: Array<ReadonlyArray<bigint | { productId: bigint | null }>>
): Promise<void> {
  const ids = new Set<bigint>();
  for (const group of groups) {
    for (const item of group) {
      if (typeof item === 'bigint') {
        ids.add(item);
      } else if (item.productId !== null) {
        ids.add(item.productId);
      }
    }
  }
  await lockProductsForEdit(tx, ids);
}

export async function loadSaleProductSnapshots(
  db: Pick<Prisma.TransactionClient, 'product'>,
  productIds: readonly bigint[],
): Promise<Map<bigint, SaleProductSnapshot>> {
  const uniqueIds = [...new Set(productIds)];
  if (uniqueIds.length === 0) return new Map();
  const products = await db.product.findMany({
    where: { id: { in: uniqueIds } },
    select: {
      id: true,
      name: true,
      spec: true,
      code: true,
      aliases: true,
      status: true,
      brand: { select: { name: true } },
      unit: { select: { name: true } },
    },
  });
  return new Map(
    products.map((p) => [
      p.id,
      {
        id: p.id,
        name: p.name,
        spec: p.spec,
        code: p.code,
        aliases: p.aliases,
        status: p.status,
        brandName: p.brand?.name ?? null,
        unitName: p.unit.name,
      },
    ]),
  );
}
