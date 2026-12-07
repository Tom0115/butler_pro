import { SALE_ITEM_KIND, type ErrorCode, type SaleItemInput, type Settlement } from '@butler/api-contracts';
import { Prisma } from '../../generated/prisma-client/client.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { parseDate } from '../../common/utils/date.js';
import { toDbId } from '../../common/utils/wire-id.js';
import { lockProductsForEdit } from '../product/item/product-lock.js';
import { SALE_ORDER_NOT_FOUND } from './sale-guard.js';
import type { SaleOrderHeadRow } from './sale-head.js';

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
    saleDate: parseDate(r.sale_date),
    remark: r.remark,
    version: r.version,
  };
}

export type LockedSaleOrder = SaleOrderHeadRow & {
  id: bigint;
  status: string;
  orderNo: string;
  totalAmount: string;
  version: number;
};

export function loadSaleItems(tx: Prisma.TransactionClient, orderId: bigint) {
  return tx.salesOrderItem.findMany({
    where: { salesOrderId: orderId },
    orderBy: { productId: 'asc' },
  });
}

export function assertDocStatus(
  status: string,
  isEditable: (status: string) => boolean,
  err: { code: ErrorCode; message: string },
): void {
  if (!isEditable(status)) throw new BizException(err.code, err.message);
}

export async function lockSaleProducts(
  tx: Prisma.TransactionClient,
  ...groups: Array<ReadonlyArray<SaleItemInput | { productId: bigint | null }>>
): Promise<void> {
  const ids = new Set<bigint>();
  for (const group of groups) {
    for (const item of group) {
      if ('kind' in item) {
        if (item.kind === SALE_ITEM_KIND.STANDARD) ids.add(toDbId(item.productId));
      } else if (item.productId != null) {
        ids.add(item.productId);
      }
    }
  }
  await lockProductsForEdit(tx, ids);
}

export function assertDocEditable(
  doc: { status: string; version: number },
  isEditable: (status: string) => boolean,
  expectedVersion: number | undefined,
  opts: { code: ErrorCode; message: string; versionConflict: { code: ErrorCode; message: string } },
): void {
  if (!isEditable(doc.status)) throw new BizException(opts.code, opts.message);
  if (expectedVersion !== undefined && doc.version !== expectedVersion) {
    throw new BizException(opts.versionConflict.code, opts.versionConflict.message, {
      currentVersion: doc.version,
      expectedVersion,
    });
  }
}
