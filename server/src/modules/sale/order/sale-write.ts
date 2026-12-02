import { Prisma } from '../../../generated/prisma-client/client.js';
import { ERR, INVENTORY_BIZ_TYPES, LOG_MODULES, type ErrorCode, type LogAction, type Settlement } from '@butler/api-contracts';
import type { AuthUser } from '../../auth/auth.decorators.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import {
  cmpMoney,
  discountPrice,
  exactMoney,
  exactQuantity,
  exactRate,
  isNegMoney,
  lineAmount,
  roundMoney,
  subMoney,
  sumMoney,
  sumQuantity,
  taxOf,
  type DecInput,
} from '@butler/money-kernel';
import { parseDate } from '../../../common/utils/date.js';
import {
  CUSTOM_PRODUCT_UNIT_REQUIRED,
  LINE_PRICE_INCONSISTENT,
  ORDER_VERSION_CONFLICT,
  assertNoDuplicateProducts,
  assertProductsPresent,
  isCompletedSalesOrder,
  productMissingMessage,
} from '../sale-shared.js';
import { buildItemSearchText, splitAliasText } from '../item-search-text.js';
import { toDbId } from '../../../common/utils/wire-id.js';

export function applyOrderDiscount(grossInput: DecInput, discountInput: DecInput): {
  gross: string;
  discount: string;
  net: string;
} {
  const gross = roundMoney(grossInput);
  if (isNegMoney(gross)) {
    throw new BizException(ERR.VALIDATION.FAILED, '折前金额不能为负');
  }
  let discount = roundMoney(discountInput);
  if (isNegMoney(discount)) discount = roundMoney('0');
  if (cmpMoney(discount, gross) > 0) discount = gross;
  return {
    gross,
    discount,
    net: subMoney(gross, discount),
  };
}

export type PricedSaleLine = {
  kind: 'standard' | 'custom';
  productId: bigint | null;
  productName: string;
  unitName: string;
  spec: string | null;
  brandName: string | null;
  productCode: string | null;
  searchText: string;
  preDiscountUnitPrice: string;
  qty: string;
  finalUnitPrice: string;
  discountRate: string;
  taxRate: string;
  lineAmount: string;
  taxAmount: string;
  remark: string | null;
};

export type SaleLineInput = {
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
};

type SaleProductSnapshot = {
  id: bigint;
  name: string;
  spec: string | null;
  code: string;
  aliases: string | null;
  brand: { name: string } | null;
  unit: { name: string } | null;
};

type PricedAmounts = {
  preDiscountUnitPrice: string;
  qty: string;
  finalUnitPrice: string;
  discountRate: string;
  taxRate: string;
  lineAmount: string;
  taxAmount: string;
};

function priceSaleLine(item: SaleLineInput): PricedAmounts {
  const preDiscountUnitPrice = exactMoney(item.preDiscountUnitPrice);
  const finalUnitPrice = exactMoney(item.finalUnitPrice);
  const discountRate = exactRate(item.discountRate);
  if (discountPrice(preDiscountUnitPrice, discountRate) !== finalUnitPrice) {
    throw new BizException(LINE_PRICE_INCONSISTENT.code, LINE_PRICE_INCONSISTENT.message);
  }
  const qty = exactQuantity(item.qty);
  const taxRate = exactRate(item.taxRate);
  const amount = lineAmount(finalUnitPrice, qty);
  return {
    preDiscountUnitPrice,
    qty,
    finalUnitPrice,
    discountRate,
    taxRate,
    lineAmount: amount,
    taxAmount: taxOf(amount, taxRate),
  };
}

function buildCustomSaleLine(item: SaleLineInput, priced: PricedAmounts): PricedSaleLine {
  const name = (item.name ?? '').trim();
  if (name === '') throw new BizException(ERR.VALIDATION.FAILED, '自定义商品需填写名称');
  const unitName = (item.unit ?? '').trim();
  if (unitName === '') {
    throw new BizException(CUSTOM_PRODUCT_UNIT_REQUIRED.code, CUSTOM_PRODUCT_UNIT_REQUIRED.message);
  }
  const spec = (item.spec ?? '').trim() || null;
  return {
    kind: 'custom',
    productId: null,
    productName: name,
    unitName,
    spec,
    brandName: null,
    productCode: null,
    searchText: buildItemSearchText({ name, spec }),
    ...priced,
    remark: item.remark,
  };
}

function buildStandardSaleLine(
  item: SaleLineInput,
  priced: PricedAmounts,
  byId: ReadonlyMap<bigint, SaleProductSnapshot>,
): PricedSaleLine {
  const productId = toDbId(item.productId as string);
  const p = byId.get(productId);
  if (!p) throw new BizException(ERR.PRODUCT.NOT_FOUND, productMissingMessage(item.productId as string));
  const unitName = p.unit?.name?.trim() ?? '';
  if (unitName === '') {
    throw new BizException(ERR.VALIDATION.FAILED, `商品 ${p.name} 缺少单位，不能开单`);
  }
  const brandName = p.brand?.name ?? null;
  return {
    kind: 'standard',
    productId,
    productName: p.name,
    unitName,
    spec: p.spec,
    brandName,
    productCode: p.code,
    searchText: buildItemSearchText({
      name: p.name,
      code: p.code,
      spec: p.spec,
      brandName,
      aliases: splitAliasText(p.aliases),
    }),
    ...priced,
    remark: item.remark,
  };
}

export async function buildSaleLines(
  items: SaleLineInput[],
  db: Pick<Prisma.TransactionClient, 'product'>,
): Promise<PricedSaleLine[]> {
  const pricedList = items.map((item) => {
    const priced = priceSaleLine(item);
    return item.productId == null ? { item, priced, custom: buildCustomSaleLine(item, priced) } : { item, priced };
  });

  const standardIds = items
    .map((i) => i.productId)
    .filter((id): id is string => id != null);
  const uniqueDbIds = [...new Set(standardIds.map((id) => toDbId(id)))];

  const products: SaleProductSnapshot[] =
    uniqueDbIds.length === 0
      ? []
      : await db.product.findMany({
          where: { id: { in: uniqueDbIds } },
          select: {
            id: true,
            name: true,
            spec: true,
            code: true,
            aliases: true,
            brand: { select: { name: true } },
            unit: { select: { name: true } },
          },
        });

  if (standardIds.length > 0) {
    assertProductsPresent(
      standardIds,
      products.map((p) => p.id),
    );
  }
  const byId = new Map(products.map((p) => [p.id, p]));
  assertNoDuplicateProducts(items, byId);

  return pricedList.map((entry) => entry.custom ?? buildStandardSaleLine(entry.item, entry.priced, byId));
}

export function saleItemCreateData(l: PricedSaleLine) {
  return {
    productId: l.productId != null ? toDbId(l.productId) : null,
    productName: l.productName,
    unitName: l.unitName,
    spec: l.spec ?? null,
    brandName: l.brandName ?? null,
    productCode: l.productCode ?? null,
    searchText: l.searchText,
    preDiscountUnitPrice: exactMoney(l.preDiscountUnitPrice),
    qty: exactQuantity(l.qty),
    finalUnitPrice: exactMoney(l.finalUnitPrice),
    discountRate: l.discountRate,
    taxRate: l.taxRate,
    lineAmount: l.lineAmount,
    taxAmount: l.taxAmount,
    remark: l.remark,
  };
}

export function computeSaleTotals(lines: PricedSaleLine[]): { gross: string; taxTotal: string } {
  return {
    gross: sumMoney([...lines.map((l) => l.lineAmount), ...lines.map((l) => l.taxAmount)]),
    taxTotal: sumMoney(lines.map((l) => l.taxAmount)),
  };
}

export const SALE_ORDER_NOT_FOUND = { code: ERR.ORDER.NOT_FOUND, message: '销售单不存在或已被删除' };

export type LockedSaleOrder = {
  status: string;
  orderNo: string;
  customerId: bigint | null;
  settlement: Settlement;
  totalAmount: string;
  discountAmount: string;
  version: number;
};

export async function lockSaleOrder(tx: Prisma.TransactionClient, id: string): Promise<LockedSaleOrder> {
  const rows = await tx.$queryRaw<
    Array<{
      status: string;
      order_no: string;
      customer_id: bigint | null;
      settlement: Settlement;
      total_amount: string;
      discount_amount: string;
      version: number;
    }>
  >`
    SELECT status::text AS status, order_no, customer_id, settlement::text AS settlement,
           total_amount::text AS total_amount, discount_amount::text AS discount_amount,
           version
    FROM sales_orders WHERE id = ${toDbId(id)} FOR UPDATE
  `;
  if (rows.length === 0) throw new BizException(SALE_ORDER_NOT_FOUND.code, SALE_ORDER_NOT_FOUND.message);
  const r = rows[0];
  return {
    status: r.status,
    orderNo: r.order_no,
    customerId: r.customer_id,
    settlement: r.settlement,
    totalAmount: r.total_amount,
    discountAmount: r.discount_amount,
    version: r.version,
  };
}

export async function lockEditableSaleOrder(
  tx: Prisma.TransactionClient,
  id: string,
  expectedVersion: number | undefined,
  opts: { code: ErrorCode; message: string },
): Promise<LockedSaleOrder> {
  const locked = await lockSaleOrder(tx, id);
  if (!isCompletedSalesOrder(locked.status)) throw new BizException(opts.code, opts.message);
  if (expectedVersion !== undefined && locked.version !== expectedVersion) {
    throw new BizException(ORDER_VERSION_CONFLICT.code, ORDER_VERSION_CONFLICT.message, {
      currentVersion: locked.version,
      expectedVersion,
    });
  }
  return locked;
}

export function calculateSaleOrderTotals(lines: PricedSaleLine[], discountAmount: string) {
  const { gross, taxTotal } = computeSaleTotals(lines);
  const { discount, net } = applyOrderDiscount(gross, discountAmount);
  return { gross, taxTotal, discount, net, totalAmount: net };
}

export function sumSaleQty(items: Array<{ qty: string | Prisma.Decimal }>): string {
  return sumQuantity(items.map((item) => item.qty));
}

export async function reverseSaleStock(
  tx: Prisma.TransactionClient,
  inventory: InventoryService,
  orderId: bigint,
  items: Array<{ productId: bigint | null; qty: string | Prisma.Decimal }>,
  operatorId: bigint,
  remark: string,
): Promise<void> {
  for (const item of items) {
    if (item.productId == null) continue;
    await inventory.changeStock(tx, {
      productId: item.productId,
      changeQty: item.qty,
      bizType: INVENTORY_BIZ_TYPES.REVERSE_SALE,
      bizId: orderId,
      operatorId,
      remark,
    });
  }
}

export async function logSaleAction(
  opLog: OperationLogService,
  operator: AuthUser,
  tx: Prisma.TransactionClient,
  action: LogAction,
  targetId: bigint,
  targetDesc: string,
  detail: Record<string, unknown>,
): Promise<void> {
  await opLog.log({
    userId: operator.id,
    username: operator.username,
    module: LOG_MODULES.SALE,
    action,
    targetId,
    targetDesc,
    detail,
  }, { tx });
}

export function saleOrderCommonData(input: {
  customerId: bigint | null;
  settlement: Settlement;
  totalAmount: string;
  taxTotal: string;
  discountAmount: string;
  saleDate: string;
  remark: string | null | undefined;
  lines: PricedSaleLine[];
}) {
  return {
    customerId: input.customerId,
    settlement: input.settlement,
    totalAmount: input.totalAmount,
    taxTotal: input.taxTotal,
    discountAmount: input.discountAmount,
    saleDate: parseDate(input.saleDate),
    remark: input.remark,
    items: { create: input.lines.map(saleItemCreateData) },
  };
}
