import {
  ERR,
  FINAL_PRICE_ABOVE_PRE_MESSAGE,
  SALES_ORDER_STATUS,
  SALE_ITEM_KIND,
  type CustomSaleItemInput,
  type SaleItemInput,
  type StandardSaleItemInput,
} from '@butler/api-contracts';
import {
  cmpDecimal,
  exactMoney,
  exactQuantity,
  exactRate,
  lineAmount,
  reconcileDiscountRate,
  taxOf,
} from '@butler/money-kernel';
import { Prisma } from '../../generated/prisma-client/client.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { exactNonNegativeMoney } from '../../common/money/values.js';
import { toDbId } from '../../common/utils/wire-id.js';
import { lockProductsForEdit } from '../product/item/product-lock.js';
import { buildItemSearchText, splitAliasText } from './item-search-text.js';
import {
  assertNoDuplicateProducts,
  assertProductsPresent,
  productMissingMessage,
} from './sale-guard.js';

export function isCompletedSalesOrder(status: string): boolean {
  return status === SALES_ORDER_STATUS.COMPLETED;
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
  const preDiscountUnitPrice = exactNonNegativeMoney(item.preDiscountUnitPrice, '单价');
  const finalUnitPrice = exactNonNegativeMoney(item.finalUnitPrice, '单价');
  if (cmpDecimal(finalUnitPrice, preDiscountUnitPrice) > 0) {
    throw new BizException(ERR.VALIDATION.FAILED, FINAL_PRICE_ABOVE_PRE_MESSAGE);
  }
  const discountRate = reconcileDiscountRate(preDiscountUnitPrice, finalUnitPrice, item.discountRate);
  const qty = exactQuantity(item.qty);
  if (cmpDecimal(qty, '0') <= 0) {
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
