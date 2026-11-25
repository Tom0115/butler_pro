import { Prisma } from '../../../generated/prisma-client/client.js';
import { ERR, INVENTORY_BIZ_TYPES, LOG_MODULES, SALE_RETURN_STATUS, type ErrorCode, type LogAction, type SaleReturnStatus, type Settlement } from '@butler/api-contracts';
import type { AuthUser } from '../../auth/auth.decorators.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { dec, sumMoney, sumQuantity } from '@butler/money-kernel';
import { parseDate } from '../../../common/utils/date.js';
import { collectProductIds, lockSaleProducts } from '../order/sale-order-support.js';
import { ORDER_VERSION_CONFLICT } from '../sale-fk-guard.js';
import type { ReturnLine } from './sale-return-line-builder.js';

export { collectProductIds, lockSaleProducts };

export const SALE_RETURN_NOT_FOUND = { code: ERR.ORDER.NOT_FOUND, message: '退货单不存在或已被删除' };

export type LockedSaleReturnOrder = {
  returnNo: string;
  status: SaleReturnStatus;
  version: number;
  customerId: bigint | null;
  settlement: Settlement;
  returnAmount: string;
};

export async function lockSaleReturnOrder(
  tx: Prisma.TransactionClient,
  id: bigint,
): Promise<LockedSaleReturnOrder> {
  const rows = await tx.$queryRaw<
    Array<{
      returnNo: string;
      status: SaleReturnStatus;
      version: number;
      customerId: bigint | null;
      settlement: Settlement;
      returnAmount: string;
    }>
  >`
    SELECT return_no AS "returnNo", status::text AS status, version, customer_id AS "customerId",
           settlement::text AS settlement, return_amount::text AS "returnAmount"
    FROM sale_return_orders WHERE id = ${id} FOR UPDATE
  `;
  if (rows.length === 0) throw new BizException(SALE_RETURN_NOT_FOUND.code, SALE_RETURN_NOT_FOUND.message);
  const row = rows[0];
  return {
    returnNo: row.returnNo,
    status: row.status,
    version: row.version,
    customerId: row.customerId,
    settlement: row.settlement,
    returnAmount: row.returnAmount,
  };
}

export async function lockEditableSaleReturnOrder(
  tx: Prisma.TransactionClient,
  id: bigint,
  expectedVersion: number | undefined,
  opts: { code: ErrorCode; message: string },
): Promise<LockedSaleReturnOrder> {
  const order = await lockSaleReturnOrder(tx, id);
  if (order.status !== SALE_RETURN_STATUS.COMPLETED) throw new BizException(opts.code, opts.message);
  if (expectedVersion !== undefined && order.version !== expectedVersion) {
    throw new BizException(ORDER_VERSION_CONFLICT.code, ORDER_VERSION_CONFLICT.message, {
      currentVersion: order.version,
      expectedVersion,
    });
  }
  return order;
}

export function calculateSaleReturnAmount(lines: ReturnLine[]): string {
  return sumMoney([...lines.map((line) => line.lineAmount), ...lines.map((line) => line.taxAmount)]);
}

export function sumReturnQty(items: Array<{ qty: string | Prisma.Decimal }>): string {
  return sumQuantity(items.map((item) => item.qty));
}

export function saleReturnOrderCommonData(input: {
  customerId: bigint | null;
  settlement: Settlement;
  returnAmount: string;
  returnDate: string;
  remark: string | null | undefined;
  lines: ReturnLine[];
}) {
  return {
    customerId: input.customerId,
    settlement: input.settlement,
    returnAmount: input.returnAmount,
    returnDate: parseDate(input.returnDate),
    remark: input.remark,
    items: {
      create: input.lines.map((line) => ({
        productId: line.productId,
        productName: line.productName,
        productCode: line.productCode,
        brandName: line.brandName,
        spec: line.spec,
        unitName: line.unitName,
        searchText: line.searchText,
        qty: line.qty,
        preDiscountUnitPrice: line.preDiscountUnitPrice,
        finalUnitPrice: line.finalUnitPrice,
        discountRate: line.discountRate,
        lineAmount: line.lineAmount,
        taxRate: line.taxRate,
        taxAmount: line.taxAmount,
        remark: line.remark,
      })),
    },
  };
}

export async function reverseReturnStock(
  tx: Prisma.TransactionClient,
  inventory: InventoryService,
  returnOrderId: bigint,
  items: Array<{ productId: bigint | null; qty: string | Prisma.Decimal }>,
  operatorId: bigint,
  remark: string,
): Promise<void> {
  for (const item of items) {
    if (item.productId == null) continue;
    await inventory.changeStock(tx, {
      productId: item.productId,
      changeQty: dec(item.qty).negated().toString(),
      bizType: INVENTORY_BIZ_TYPES.REVERSE_RETURN,
      bizId: returnOrderId,
      operatorId,
      remark,
    });
  }
}

export async function addReturnStock(
  tx: Prisma.TransactionClient,
  inventory: InventoryService,
  returnOrderId: bigint,
  requested: Map<bigint, Prisma.Decimal | string>,
  operatorId: bigint,
): Promise<void> {
  const ordered = [...requested.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  for (const [productId, qty] of ordered) {
    await inventory.changeStock(tx, {
      productId,
      changeQty: qty,
      bizType: INVENTORY_BIZ_TYPES.SALE_RETURN,
      bizId: returnOrderId,
      operatorId,
    });
  }
}

export async function logSaleReturnAction(
  opLog: OperationLogService,
  operator: AuthUser,
  tx: Prisma.TransactionClient,
  action: LogAction,
  returnOrderId: bigint,
  returnNo: string,
  detail: Record<string, unknown>,
): Promise<void> {
  await opLog.log({
    userId: operator.id,
    username: operator.username,
    module: LOG_MODULES.SALE,
    action,
    targetId: returnOrderId,
    targetDesc: `退货单 ${returnNo}`,
    detail,
  }, { tx });
}