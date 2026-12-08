import {
  ERR,
  FINAL_PRICE_ABOVE_PRE_MESSAGE,
  SALE_ITEM_KIND,
  SALE_ITEMS_MAX,
  type CustomSaleItemInput,
  type SaleItemInput,
  type StandardSaleItemInput,
} from '@butler/api-contracts';
import {
  cmpDecimal,
  exactQuantity,
  exactRate,
  lineAmount,
  reconcileDiscountRate,
  taxOf,
} from '@butler/money-kernel';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { exactNonNegativeMoney } from '../../common/money/values.js';
import { toDbId } from '../../common/utils/wire-id.js';
import { buildItemSearchText, splitAliasText } from './item-search-text.js';
import { assertNoDuplicateProducts, assertProductsPresent } from './sale-guard.js';

export type SaleLinePricing = {
  preDiscountUnitPrice: string;
  qty: string;
  finalUnitPrice: string;
  discountRate: string;
  taxRate: string;
  lineAmount: string;
  taxAmount: string;
};

export type SaleLineProductSnapshot = {
  name: string;
  spec: string | null;
  code: string;
  aliases: string | null;
  brandName: string | null;
  unitName: string;
};

export type PlannedStandardSaleLine = {
  kind: typeof SALE_ITEM_KIND.STANDARD;
  productId: bigint;
  pricing: SaleLinePricing;
  remark: string | null;
};

export type PlannedCustomSaleLine = {
  kind: typeof SALE_ITEM_KIND.CUSTOM;
  name: string;
  unit: string;
  spec: string | null;
  pricing: SaleLinePricing;
  remark: string | null;
};

export type PlannedSaleLine = PlannedStandardSaleLine | PlannedCustomSaleLine;

export type PlannedSaleLines = {
  items: readonly PlannedSaleLine[];
  standardProductIds: readonly bigint[];
};

type FinalizedSaleLineBase = SaleLinePricing & {
  productName: string;
  unitName: string;
  spec: string | null;
  searchText: string;
  remark: string | null;
};

export type StandardSaleLine = FinalizedSaleLineBase & {
  kind: typeof SALE_ITEM_KIND.STANDARD;
  productId: bigint;
  brandName: string | null;
  productCode: string;
};

export type CustomSaleLine = FinalizedSaleLineBase & {
  kind: typeof SALE_ITEM_KIND.CUSTOM;
  productId: null;
  brandName: null;
  productCode: null;
};

export type FinalizedSaleLine = StandardSaleLine | CustomSaleLine;

export type SaleItemWriteData = SaleLinePricing & {
  productId: bigint | null;
  productName: string;
  unitName: string;
  spec: string | null;
  brandName: string | null;
  productCode: string | null;
  searchText: string;
  remark: string | null;
};

type ResolvedSaleLine =
  | { kind: typeof SALE_ITEM_KIND.CUSTOM; entry: PlannedCustomSaleLine }
  | {
      kind: typeof SALE_ITEM_KIND.STANDARD;
      entry: PlannedStandardSaleLine;
      snapshot: SaleLineProductSnapshot;
    };

function requireNonBlankText(raw: string, message: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new BizException(ERR.VALIDATION.FAILED, message);
  }
  return trimmed;
}

function normalizeOptionalText(raw: string | null): string | null {
  if (raw === null) return null;
  const trimmed = raw.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function priceSaleLine(item: SaleItemInput): SaleLinePricing {
  const preDiscountUnitPrice = exactNonNegativeMoney(item.preDiscountUnitPrice, '折前单价');
  const finalUnitPrice = exactNonNegativeMoney(item.finalUnitPrice, '折后单价');
  if (cmpDecimal(finalUnitPrice, preDiscountUnitPrice) > 0) {
    throw new BizException(ERR.VALIDATION.FAILED, FINAL_PRICE_ABOVE_PRE_MESSAGE);
  }
  const discountRate = reconcileDiscountRate(preDiscountUnitPrice, finalUnitPrice, item.discountRate);
  const qty = exactQuantity(item.qty);
  if (cmpDecimal(qty, '0') <= 0) {
    throw new BizException(ERR.VALIDATION.FAILED, '数量须大于 0');
  }
  const taxRate = exactRate(item.taxRate, '税率');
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

function planCustomLine(item: CustomSaleItemInput): PlannedCustomSaleLine {
  return {
    kind: SALE_ITEM_KIND.CUSTOM,
    name: requireNonBlankText(item.name, '自定义商品需填写名称'),
    unit: requireNonBlankText(item.unit, '自定义商品需填写单位'),
    spec: normalizeOptionalText(item.spec),
    pricing: priceSaleLine(item),
    remark: normalizeOptionalText(item.remark),
  };
}

function planStandardLine(item: StandardSaleItemInput): PlannedStandardSaleLine {
  return {
    kind: SALE_ITEM_KIND.STANDARD,
    productId: toDbId(item.productId),
    pricing: priceSaleLine(item),
    remark: normalizeOptionalText(item.remark),
  };
}

function finalizeCustomLine(entry: PlannedCustomSaleLine): CustomSaleLine {
  return {
    kind: SALE_ITEM_KIND.CUSTOM,
    productId: null,
    productName: entry.name,
    unitName: entry.unit,
    spec: entry.spec,
    brandName: null,
    productCode: null,
    searchText: buildItemSearchText({ name: entry.name, spec: entry.spec }),
    ...entry.pricing,
    remark: entry.remark,
  };
}

function finalizeStandardLine(
  entry: PlannedStandardSaleLine,
  snapshot: SaleLineProductSnapshot,
): StandardSaleLine {
  return {
    kind: SALE_ITEM_KIND.STANDARD,
    productId: entry.productId,
    productName: snapshot.name,
    unitName: snapshot.unitName,
    spec: snapshot.spec,
    brandName: snapshot.brandName,
    productCode: snapshot.code,
    searchText: buildItemSearchText({
      name: snapshot.name,
      code: snapshot.code,
      spec: snapshot.spec,
      brandName: snapshot.brandName,
      aliases: splitAliasText(snapshot.aliases),
    }),
    ...entry.pricing,
    remark: entry.remark,
  };
}

export function planSaleLines(items: readonly SaleItemInput[]): PlannedSaleLines {
  if (items.length === 0) {
    throw new BizException(ERR.VALIDATION.FAILED, '明细不能为空');
  }
  if (items.length > SALE_ITEMS_MAX) {
    throw new BizException(
      ERR.VALIDATION.FAILED,
      `一单最多 ${SALE_ITEMS_MAX} 行明细，请拆分成多单`,
    );
  }
  const uniqueProductIds = new Set<bigint>();
  const planned = items.map((item): PlannedSaleLine => {
    if (item.kind === SALE_ITEM_KIND.CUSTOM) {
      return planCustomLine(item);
    }
    const line = planStandardLine(item);
    uniqueProductIds.add(line.productId);
    return line;
  });
  return { items: planned, standardProductIds: [...uniqueProductIds] };
}

export function finalizeSaleLines(
  planned: PlannedSaleLines,
  snapshots: ReadonlyMap<bigint, SaleLineProductSnapshot>,
): FinalizedSaleLine[] {
  const standardIds: bigint[] = [];
  const resolved: ResolvedSaleLine[] = [];
  for (const entry of planned.items) {
    if (entry.kind === SALE_ITEM_KIND.CUSTOM) {
      resolved.push({ kind: SALE_ITEM_KIND.CUSTOM, entry });
      continue;
    }
    standardIds.push(entry.productId);
    const snapshot = snapshots.get(entry.productId);
    if (snapshot !== undefined) {
      resolved.push({ kind: SALE_ITEM_KIND.STANDARD, entry, snapshot });
    }
  }
  assertProductsPresent(standardIds, snapshots);
  assertNoDuplicateProducts(planned.items, snapshots);
  return resolved.map((item) =>
    item.kind === SALE_ITEM_KIND.CUSTOM
      ? finalizeCustomLine(item.entry)
      : finalizeStandardLine(item.entry, item.snapshot),
  );
}

export function toSaleItemWriteData(line: FinalizedSaleLine): SaleItemWriteData {
  return {
    productId: line.productId,
    productName: line.productName,
    unitName: line.unitName,
    spec: line.spec,
    brandName: line.brandName,
    productCode: line.productCode,
    searchText: line.searchText,
    preDiscountUnitPrice: line.preDiscountUnitPrice,
    qty: line.qty,
    finalUnitPrice: line.finalUnitPrice,
    discountRate: line.discountRate,
    taxRate: line.taxRate,
    lineAmount: line.lineAmount,
    taxAmount: line.taxAmount,
    remark: line.remark,
  };
}
