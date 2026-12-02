import { Prisma } from '../../../generated/prisma-client/client.js';
import { ERR, INVENTORY_BIZ_TYPES, LOG_MODULES, SALE_RETURN_STATUS, type ErrorCode, type LogAction, type SaleReturnStatus, type Settlement } from '@butler/api-contracts';
import type { AuthUser } from '../../auth/auth.decorators.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import {
  dec,
  discountPrice,
  exactMoney,
  exactQuantity,
  exactRate,
  lineAmount,
  sumMoney,
  sumQuantity,
  taxOf,
} from '@butler/money-kernel';
import { parseDate } from '../../../common/utils/date.js';
import {
  CUSTOM_PRODUCT_UNIT_REQUIRED,
  LINE_PRICE_INCONSISTENT,
  ORDER_VERSION_CONFLICT,
  assertNoDuplicateProductNames,
  assertProductsPresent,
  productMissingMessage,
} from '../sale-shared.js';
import { buildItemSearchText, splitAliasText } from '../item-search-text.js';
import { toDbId } from '../../../common/utils/wire-id.js';

export interface ReturnLine {
  productId: bigint | null;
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
  taxRate: string;
  lineAmount: string;
  taxAmount: string;
  remark: string | null;
}

export async function buildReturnLines(
  items: Array<{
    productId: string | null;
    name: string | null;
    unit: string | null;
    spec: string | null;
    qty: string;
    preDiscountUnitPrice: string;
    finalUnitPrice: string;
    discountRate: string;
    taxRate: string;
    remark: string | null;
  }>,
  db: Pick<Prisma.TransactionClient, 'product'>,
): Promise<ReturnLine[]> {
  items.forEach((i, idx) => {
    if (i.productId == null && (i.name ?? '').trim() === '') {
      throw new BizException(ERR.VALIDATION.FAILED, `第 ${idx + 1} 行自定义商品名称必填`, [
        { field: `items.${idx}.name`, message: '请输入名称' },
      ]);
    }
  });
  const stdIds = items.map((i) => i.productId).filter((v): v is string => v != null);
  const products = await db.product.findMany({
    where: { id: { in: stdIds.map((v) => toDbId(v)) } },
    select: {
      id: true,
      name: true,
      code: true,
      spec: true,
      aliases: true,
      brand: { select: { name: true } },
      unit: { select: { name: true } },
    },
  });
  assertNoDuplicateProductNames(products);
  assertProductsPresent(stdIds, products.map((p) => p.id));
  const byId = new Map(products.map((p) => [p.id, p]));
  return items.map((i) => {
    const expectedFinal = discountPrice(i.preDiscountUnitPrice, i.discountRate);
    if (expectedFinal !== exactMoney(i.finalUnitPrice)) {
      throw new BizException(LINE_PRICE_INCONSISTENT.code, LINE_PRICE_INCONSISTENT.message);
    }
    const amount = lineAmount(i.finalUnitPrice, i.qty);
    const taxAmount = taxOf(amount, i.taxRate);
    const qty = exactQuantity(i.qty);
    const preDiscountUnitPrice = exactMoney(i.preDiscountUnitPrice);
    const finalUnitPrice = exactMoney(i.finalUnitPrice);
    const taxRate = exactRate(i.taxRate);
    const discountRate = exactRate(i.discountRate);
    if (i.productId == null) {
      const name = (i.name ?? '').trim();
      const unitName = i.unit?.trim() || '';
      if (unitName === '') throw new BizException(CUSTOM_PRODUCT_UNIT_REQUIRED.code, CUSTOM_PRODUCT_UNIT_REQUIRED.message);
      const spec = i.spec?.trim() || null;
      return {
        productId: null,
        productName: name,
        productCode: null,
        brandName: null,
        spec,
        unitName,
        searchText: buildItemSearchText({ name, spec }),
        qty,
        preDiscountUnitPrice,
        finalUnitPrice,
        discountRate,
        taxRate,
        lineAmount: amount,
        taxAmount,
        remark: i.remark?.trim() || null,
      };
    }
    const p = byId.get(toDbId(i.productId));
    if (!p) throw new BizException(ERR.PRODUCT.NOT_FOUND, productMissingMessage(i.productId));
    return {
      productId: toDbId(i.productId),
      productName: p.name,
      productCode: p.code,
      brandName: p.brand?.name ?? null,
      spec: p.spec,
      unitName: (() => {
        const unitName = p.unit?.name ?? null;
        if (unitName == null || unitName.trim() === '') {
          throw new BizException(ERR.VALIDATION.FAILED, `商品 ${p.name} 缺少单位，不能退货`);
        }
        return unitName;
      })(),
      searchText: buildItemSearchText({
        name: p.name,
        code: p.code,
        spec: p.spec,
        brandName: p.brand?.name ?? null,
        aliases: splitAliasText(p.aliases),
      }),
      qty,
      preDiscountUnitPrice,
      finalUnitPrice,
      discountRate,
      taxRate,
      lineAmount: amount,
      taxAmount,
      remark: i.remark?.trim() || null,
    };
  });
}

export function mergeQtyByProduct(lines: ReturnLine[]): Map<bigint, string> {
  const m = new Map<bigint, string[]>();
  for (const line of lines) {
    if (line.productId == null) continue;
    const list = m.get(line.productId);
    if (list) list.push(line.qty);
    else m.set(line.productId, [line.qty]);
  }
  return new Map([...m.entries()].map(([productId, qtys]) => [productId, sumQuantity(qtys)]));
}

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
