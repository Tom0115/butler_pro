import {
  ERR,
  FINAL_PRICE_ABOVE_PRE_MESSAGE,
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
import type { Prisma } from '../../generated/prisma-client/client.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { exactNonNegativeMoney } from '../../common/money/values.js';
import { toDbId } from '../../common/utils/wire-id.js';
import { buildItemSearchText, splitAliasText } from './item-search-text.js';
import { assertNoDuplicateProducts, assertProductsPresent } from './sale-guard.js';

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

type PricedAmounts = {
  preDiscountUnitPrice: string;
  qty: string;
  finalUnitPrice: string;
  discountRate: string;
  taxRate: string;
  lineAmount: string;
  taxAmount: string;
};

type PreparedStandardEntry = {
  kind: typeof SALE_ITEM_KIND.STANDARD;
  item: StandardSaleItemInput;
  productId: bigint;
  priced: PricedAmounts;
};

type PreparedCustomEntry = {
  kind: typeof SALE_ITEM_KIND.CUSTOM;
  line: CustomPricedSaleLine;
};

export type PreparedSaleLines = {
  entries: ReadonlyArray<PreparedStandardEntry | PreparedCustomEntry>;
  standardProductIds: readonly bigint[];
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
  entry: PreparedStandardEntry,
  snapshots: ReadonlyMap<bigint, SaleProductSnapshot>,
): StandardPricedSaleLine {
  const p = snapshots.get(entry.productId);
  if (!p) {
    assertProductsPresent([entry.productId], snapshots);
    throw new Error(`unreachable: missing product ${entry.productId}`);
  }
  return {
    kind: SALE_ITEM_KIND.STANDARD,
    productId: entry.productId,
    productName: p.name,
    unitName: p.unitName,
    spec: p.spec,
    brandName: p.brandName,
    productCode: p.code,
    searchText: buildItemSearchText({
      name: p.name,
      code: p.code,
      spec: p.spec,
      brandName: p.brandName,
      aliases: splitAliasText(p.aliases),
    }),
    ...entry.priced,
    remark: entry.item.remark,
  };
}

export function prepareSaleLines(items: readonly SaleItemInput[]): PreparedSaleLines {
  if (items.length === 0) {
    throw new BizException(ERR.VALIDATION.FAILED, '明细不能为空');
  }
  const uniqueDbIdSet = new Set<bigint>();
  const entries = items.map((item): PreparedStandardEntry | PreparedCustomEntry => {
    const priced = priceSaleLine(item);
    if (item.kind === SALE_ITEM_KIND.CUSTOM) {
      return { kind: SALE_ITEM_KIND.CUSTOM, line: buildCustomSaleLine(item, priced) };
    }
    const productId = toDbId(item.productId);
    uniqueDbIdSet.add(productId);
    return { kind: SALE_ITEM_KIND.STANDARD, item, productId, priced };
  });
  return { entries, standardProductIds: [...uniqueDbIdSet] };
}

export async function loadSaleProductSnapshots(
  db: Pick<Prisma.TransactionClient, 'product'>,
  productIds: readonly bigint[],
): Promise<Map<bigint, SaleProductSnapshot>> {
  if (productIds.length === 0) return new Map();
  const products = await db.product.findMany({
    where: { id: { in: [...productIds] } },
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

export function assembleSaleLines(
  prepared: PreparedSaleLines,
  snapshots: ReadonlyMap<bigint, SaleProductSnapshot>,
): PricedSaleLine[] {
  assertProductsPresent(prepared.standardProductIds, snapshots);
  assertNoDuplicateProducts(prepared.entries, snapshots);
  return prepared.entries.map((entry) =>
    entry.kind === SALE_ITEM_KIND.CUSTOM ? entry.line : buildStandardSaleLine(entry, snapshots),
  );
}

export function toSaleItemCreateData(l: PricedSaleLine) {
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
