import { Prisma } from '../../../generated/prisma-client/client.js';
import { ERR } from '@butler/api-contracts';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { CUSTOM_PRODUCT_UNIT_REQUIRED, LINE_PRICE_INCONSISTENT, assertNoDuplicateProductIds } from '../order-items.js';
import { productMissingMessage, assertProductsPresent } from '../product-assert.js';
import { buildItemSearchText, splitAliasText } from '../../../common/utils/search-text.js';
import {
  discountPrice,
  exactMoney,
  exactQuantity,
  lineAmount,
  exactRate,
  sumQuantity,
  taxOf,
} from '@butler/money-kernel';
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
  assertNoDuplicateProductIds(stdIds);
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
        searchText: buildItemSearchText({ name, spec, unit: unitName }),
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
        unit: p.unit?.name ?? null,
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