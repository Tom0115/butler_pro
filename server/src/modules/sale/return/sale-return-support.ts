import { Prisma } from '../../../generated/prisma-client/client.js';
import { ERR, INVENTORY_BIZ_TYPES, LOG_MODULES, type ErrorCode, type LogAction } from '@butler/api-contracts';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { PRODUCT_DELETED_ON_WRITE } from '../../../common/utils/product-assert.js';
import { money, quantity, sumMoney, sumQuantities } from '../../../common/money/index.js';
import { parseDate } from '../../../common/utils/date.js';
import { withSaleWriteTx, collectProductIds, lockSaleProducts } from '../order/sale-order-support.js';
import type { ReturnLine } from './sale-return-line-builder.js';

export { collectProductIds, lockSaleProducts };
export const withSaleReturnWriteTx = withSaleWriteTx;

export type LockedSaleReturnOrder = {
  returnNo: string;
  status: string;
  version: number;
  customerId: bigint | null;
  settlement: 'cash' | 'credit';
  returnAmount: string;
};

export async function lockSaleReturnOrder(
  tx: Prisma.TransactionClient,
  id: bigint,
): Promise<LockedSaleReturnOrder> {
  const rows = await tx.$queryRaw<
    Array<{
      returnNo: string;
      status: string;
      version: number;
      customerId: bigint | null;
      settlement: 'cash' | 'credit';
      returnAmount: string;
    }>
  >`
    SELECT return_no AS "returnNo", status::text AS status, version, customer_id AS "customerId",
           settlement::text AS settlement, return_amount::text AS "returnAmount"
    FROM sale_return_orders WHERE id = ${id} FOR UPDATE
  `;
  if (rows.length === 0) throw new BizException(ERR.ORDER.NOT_EDITABLE, '退货单不存在或已被删除');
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
  opts: { code: ErrorCode; message: string; versionMessage?: string },
): Promise<LockedSaleReturnOrder> {
  const order = await lockSaleReturnOrder(tx, id);
  if (order.status !== 'completed') throw new BizException(opts.code, opts.message);
  if (expectedVersion !== undefined && order.version !== expectedVersion) {
    throw new BizException(opts.code, opts.versionMessage ?? '单据已被他人修改，请刷新后重试');
  }
  return order;
}

export function calculateSaleReturnAmount(lines: ReturnLine[]): string {
  return sumMoney([...lines.map((line) => line.lineAmount), ...lines.map((line) => line.taxAmount)]).toWire();
}

export function sumReturnQty(items: Array<{ qty: string | Prisma.Decimal }>): string {
  return sumQuantities(items.map((item) => item.qty)).toWire();
}

export function saleReturnOrderCommonData(input: {
  customerId: bigint | null;
  settlement: 'cash' | 'credit';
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
      changeQty: quantity(item.qty).negated().toDecimal().toString(),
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
  requested: Map<number, Prisma.Decimal | string>,
  operatorId: bigint,
): Promise<void> {
  const ordered = [...requested.entries()].sort((a, b) => a[0] - b[0]);
  for (const [productId, qty] of ordered) {
    await inventory.changeStock(tx, {
      productId: BigInt(productId),
      changeQty: qty,
      bizType: INVENTORY_BIZ_TYPES.SALE_RETURN,
      bizId: returnOrderId,
      operatorId,
    });
  }
}

export async function logSaleReturnAction(
  opLog: OperationLogService,
  operator: JwtUserPayload,
  tx: Prisma.TransactionClient,
  action: LogAction,
  returnOrderId: bigint,
  returnNo: string,
  detail: Record<string, unknown>,
): Promise<void> {
  await opLog.log({
    userId: BigInt(operator.sub),
    username: operator.username,
    module: LOG_MODULES.SALE,
    action,
    targetId: returnOrderId,
    targetDesc: `退货单 ${returnNo}`,
    detail,
  }, { tx });
}

export function saleReturnFkGuard(context: string, notFound?: { code: ErrorCode; message: string }) {
  return {
    fkByField: (field: string) => {
      if (field.includes('product')) return PRODUCT_DELETED_ON_WRITE;
      if (field.includes('customer')) {
        return { code: ERR.CUSTOMER.NOT_FOUND, message: '客户不存在或已被删除，请重新选择' };
      }
      if (field.includes('operator') || field.includes('user')) {
        return { code: ERR.SYSTEM.USER_NOT_FOUND, message: '操作账号不存在，请重新登录' };
      }
      if (field.includes('sales_order')) {
        return {
          code: ERR.ORDER.NOT_EDITABLE,
          message: '原销售单不存在或已被删除；原单仅为可选带数，可直接不关联原单重新提交',
        };
      }
      return undefined;
    },
    fk: PRODUCT_DELETED_ON_WRITE,
    context,
    notFound,
  };
}