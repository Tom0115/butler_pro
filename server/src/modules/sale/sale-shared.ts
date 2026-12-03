import {
  ERR,
  FINAL_PRICE_ABOVE_PRE_MESSAGE,
  SALE_ITEM_KIND,
  SALES_ORDER_STATUS,
  type CustomSaleItemInput,
  type ErrorCode,
  type ProductNotFoundDetails,
  type SaleItemInput,
  type StandardSaleItemInput,
} from '@butler/api-contracts';
import {
  cmpMoney,
  exactMoney,
  exactQuantity,
  exactRate,
  isNegMoney,
  lineAmount,
  reconcileDiscountRate,
  taxOf,
} from '@butler/money-kernel';
import { Prisma } from '../../generated/prisma-client/client.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { toWireId, toDbId } from '../../common/utils/wire-id.js';
import { formatDate } from '../../common/utils/date.js';
import { CUSTOMER_NOT_FOUND_ON_WRITE } from '../customer/customer-lock.js';
import { lockProductsForEdit } from '../product/item/product-lock.js';
import { buildItemSearchText, splitAliasText } from './item-search-text.js';

export const PRODUCT_DELETED_ON_WRITE = {
  code: ERR.PRODUCT.NOT_FOUND,
  message: '商品在提交瞬间被删除，请刷新后重新选择该商品',
};

const MESSAGE_LIMIT = 5;

export function productMissingMessage(productId: string): string {
  return `商品 ${productId} 不存在`;
}

export function missingProductIds(
  requestedIds: readonly (string | null | undefined)[],
  foundIds: readonly bigint[],
): string[] {
  const found = new Set(foundIds.map((id) => toWireId(id)));
  const requested = requestedIds.filter((id): id is string => id != null);
  return [...new Set(requested)].filter((id) => !found.has(id)).sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0));
}

export function assertProductsPresent(
  requestedIds: readonly (string | null | undefined)[],
  foundIds: readonly bigint[],
): void {
  const missing = missingProductIds(requestedIds, foundIds);
  if (missing.length === 0) return;
  const shown = missing.slice(0, MESSAGE_LIMIT).join('、');
  throw new BizException(ERR.PRODUCT.NOT_FOUND, productMissingMessage(shown), {
    missingProductIds: missing,
  } satisfies ProductNotFoundDetails);
}

export const SALE_ITEM_PRODUCT_DUPLICATED = {
  code: ERR.ORDER.ITEM_PRODUCT_DUPLICATED,
  message: '明细中存在重复商品，请合并同商品行',
};

export type DuplicateProductDetail = {
  productId: string;
  name: string;
  spec: string | null;
  indices: number[];
};

export type SaleItemKindRef =
  | { kind: typeof SALE_ITEM_KIND.STANDARD; productId: string }
  | { kind: typeof SALE_ITEM_KIND.CUSTOM };

export function assertNoDuplicateProducts(
  items: ReadonlyArray<SaleItemKindRef>,
  byId: ReadonlyMap<bigint, { name: string; spec?: string | null }>,
): void {
  const groups = new Map<bigint, number[]>();
  items.forEach((item, idx) => {
    if (item.kind !== SALE_ITEM_KIND.STANDARD) return;
    const id = toDbId(item.productId);
    const list = groups.get(id);
    if (list) list.push(idx);
    else groups.set(id, [idx]);
  });
  const dups: DuplicateProductDetail[] = [];
  for (const [id, indices] of groups) {
    if (indices.length < 2) continue;
    const productId = toWireId(id);
    const info = byId.get(id);
    dups.push({
      productId,
      name: info?.name ?? productId,
      spec: info?.spec?.trim() || null,
      indices,
    });
  }
  if (dups.length > 0) {
    const shown = dups
      .slice(0, MESSAGE_LIMIT)
      .map((d) => (d.spec ? `${d.name}（${d.spec}）` : d.name))
      .join('、');
    throw new BizException(
      SALE_ITEM_PRODUCT_DUPLICATED.code,
      `明细中存在重复商品（${shown}），请合并同商品行`,
      dups,
    );
  }
}

export const ORDER_VERSION_CONFLICT = {
  code: ERR.ORDER.VERSION_CONFLICT,
  message: '单据已被他人修改，请刷新后重试',
};

export function saleFkGuard(context: string, notFound?: { code: ErrorCode; message: string }) {
  return {
    fkByField: (field: string) => {
      if (field.includes('product')) return PRODUCT_DELETED_ON_WRITE;
      if (field.includes('customer')) {
        return CUSTOMER_NOT_FOUND_ON_WRITE;
      }
      if (field.includes('creator') || field.includes('operator') || field.includes('user')) {
        return { code: ERR.SYSTEM.USER_NOT_FOUND, message: '操作账号不存在，请重新登录' };
      }
      if (field.includes('sales_order')) {
        return {
          code: ERR.ORDER.NOT_FOUND,
          message: '原销售单不存在或已被删除；原单仅为可选带数，可直接不关联原单重新提交',
        };
      }
      return undefined;
    },
    uniqueByField: (target: string) => {
      if (target.includes('order_product') || target.includes('return_product')) {
        return SALE_ITEM_PRODUCT_DUPLICATED;
      }
      return undefined;
    },
    fk: PRODUCT_DELETED_ON_WRITE,
    context,
    notFound,
  };
}

export function isCompletedSalesOrder(status: string): boolean {
  return status === SALES_ORDER_STATUS.COMPLETED;
}

const SCOPES = {
  sales_orders: 'XS',
  sale_return_orders: 'TH',
} as const;

type OrderNoTable = keyof typeof SCOPES;

function pad(n: number): string {
  return String(n).padStart(4, '0');
}

export async function nextOrderNo(
  db: { $queryRaw: Prisma.TransactionClient['$queryRaw'] },
  table: OrderNoTable,
): Promise<string> {
  const scope = SCOPES[table];
  const day = formatDate();
  const rows = await db.$queryRaw<Array<{ seq: number }>>`
    INSERT INTO order_no_counters (scope, day, seq)
    VALUES (${scope}, ${day}::date, 1)
    ON CONFLICT (scope, day)
    DO UPDATE SET seq = order_no_counters.seq + 1
    RETURNING seq
  `;
  const seq = rows[0]?.seq;
  if (seq == null) {
    throw new Error(`单号计数器未返回序号（scope=${scope} day=${day}）`);
  }
  return `${scope}${day.replace(/-/g, '')}-${pad(seq)}`;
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

type PricedSaleLineBase = {
  productName: string;
  unitName: string;
  spec: string | null;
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

export type StandardPricedSaleLine = PricedSaleLineBase & {
  kind: typeof SALE_ITEM_KIND.STANDARD;
  productId: bigint;
  brandName: string | null;
  productCode: string;
};

export type CustomPricedSaleLine = PricedSaleLineBase & {
  kind: typeof SALE_ITEM_KIND.CUSTOM;
  productId: null;
  brandName: null;
  productCode: null;
};

export type PricedSaleLine = StandardPricedSaleLine | CustomPricedSaleLine;

type SaleProductSnapshot = {
  id: bigint;
  name: string;
  spec: string | null;
  code: string;
  aliases: string | null;
  brand: { name: string } | null;
  unit: { name: string };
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

function priceSaleLine(item: SaleItemInput): PricedAmounts {
  const preDiscountUnitPrice = exactMoney(item.preDiscountUnitPrice);
  const finalUnitPrice = exactMoney(item.finalUnitPrice);
  if (isNegMoney(preDiscountUnitPrice) || isNegMoney(finalUnitPrice)) {
    throw new BizException(ERR.VALIDATION.FAILED, '单价不能为负');
  }
  if (cmpMoney(finalUnitPrice, preDiscountUnitPrice) > 0) {
    throw new BizException(ERR.VALIDATION.FAILED, FINAL_PRICE_ABOVE_PRE_MESSAGE);
  }
  const discountRate = reconcileDiscountRate(preDiscountUnitPrice, finalUnitPrice, item.discountRate);
  const qty = exactQuantity(item.qty);
  if (cmpMoney(qty, '0') <= 0) {
    throw new BizException(ERR.VALIDATION.FAILED, '数量须大于 0');
  }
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

function buildCustomSaleLine(item: CustomSaleItemInput, priced: PricedAmounts): CustomPricedSaleLine {
  return {
    kind: SALE_ITEM_KIND.CUSTOM,
    productId: null,
    productName: item.name,
    unitName: item.unit,
    spec: item.spec,
    brandName: null,
    productCode: null,
    searchText: buildItemSearchText({ name: item.name, spec: item.spec }),
    ...priced,
    remark: item.remark,
  };
}

function buildStandardSaleLine(
  item: StandardSaleItemInput,
  productId: bigint,
  priced: PricedAmounts,
  byId: ReadonlyMap<bigint, SaleProductSnapshot>,
): StandardPricedSaleLine {
  const p = byId.get(productId);
  if (!p) throw new BizException(ERR.PRODUCT.NOT_FOUND, productMissingMessage(item.productId));
  const brandName = p.brand?.name ?? null;
  return {
    kind: SALE_ITEM_KIND.STANDARD,
    productId,
    productName: p.name,
    unitName: p.unit.name,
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
  items: readonly SaleItemInput[],
  db: Pick<Prisma.TransactionClient, 'product'>,
): Promise<PricedSaleLine[]> {
  if (items.length === 0) {
    throw new BizException(ERR.VALIDATION.FAILED, '明细不能为空');
  }
  const standardWireIds: string[] = [];
  const uniqueDbIdSet = new Set<bigint>();
  const pricedList = items.map((item) => {
    const priced = priceSaleLine(item);
    if (item.kind === SALE_ITEM_KIND.CUSTOM) {
      return { kind: SALE_ITEM_KIND.CUSTOM, line: buildCustomSaleLine(item, priced) };
    }
    const productId = toDbId(item.productId);
    standardWireIds.push(item.productId);
    uniqueDbIdSet.add(productId);
    return { kind: SALE_ITEM_KIND.STANDARD, item, productId, priced };
  });

  const uniqueDbIds = [...uniqueDbIdSet];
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

  if (standardWireIds.length > 0) {
    assertProductsPresent(
      standardWireIds,
      products.map((p) => p.id),
    );
  }
  const byId = new Map(products.map((p) => [p.id, p]));
  assertNoDuplicateProducts(items, byId);

  return pricedList.map((entry) =>
    entry.kind === SALE_ITEM_KIND.CUSTOM
      ? entry.line
      : buildStandardSaleLine(entry.item, entry.productId, entry.priced, byId),
  );
}

export function saleItemCreateData(l: PricedSaleLine) {
  return {
    productId: l.productId,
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
