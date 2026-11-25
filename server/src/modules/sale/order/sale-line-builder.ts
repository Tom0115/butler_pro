import { Prisma } from '../../../generated/prisma-client/client.js';
import { ERR } from '@butler/api-contracts';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { CUSTOM_PRODUCT_UNIT_REQUIRED, LINE_PRICE_INCONSISTENT, assertNoDuplicateProductIds } from '../order-items.js';
import { productMissingMessage, assertProductsPresent } from '../product-assert.js';
import { buildItemSearchText, splitAliasText } from '../../../common/utils/search-text.js';
import { discountPrice, exactMoney, lineAmount, exactRate, taxOf } from '@butler/money-kernel';
import { toDbId } from '../../../common/utils/wire-id.js';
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

export async function buildSaleLines(
  items: SaleLineInput[],
  db: Pick<Prisma.TransactionClient, 'product'>,
): Promise<PricedSaleLine[]> {
  const standard = items.filter((i) => i.productId != null);
  assertNoDuplicateProductIds(standard.map((i) => i.productId as string));
  const products = await db.product.findMany({
    where: { id: { in: standard.map((i) => toDbId(i.productId as string)) } },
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
  assertProductsPresent(
    standard.map((i) => i.productId as string),
    products.map((p) => p.id),
  );
  const byId = new Map(products.map((p) => [p.id, p]));
  return items.map((i) => {
    const expectedFinal = discountPrice(i.preDiscountUnitPrice, i.discountRate);
    if (expectedFinal !== exactMoney(i.finalUnitPrice)) {
      throw new BizException(LINE_PRICE_INCONSISTENT.code, LINE_PRICE_INCONSISTENT.message);
    }
    const amount = lineAmount(i.finalUnitPrice, i.qty);
    const taxAmount = taxOf(amount, i.taxRate);
    if (i.productId == null) {
      const name = (i.name ?? '').trim();
      if (name === '') throw new BizException(ERR.VALIDATION.FAILED, '自定义商品需填写名称');
      const unitName = (i.unit ?? '').trim();
      if (unitName === '') throw new BizException(CUSTOM_PRODUCT_UNIT_REQUIRED.code, CUSTOM_PRODUCT_UNIT_REQUIRED.message);
      const spec = (i.spec ?? '').trim() || null;
      return {
        kind: 'custom',
        productId: null,
        productName: name,
        unitName,
        spec,
        brandName: null,
        productCode: null,
        searchText: buildItemSearchText({ name, spec, unit: unitName }),
        preDiscountUnitPrice: i.preDiscountUnitPrice,
        qty: i.qty,
        finalUnitPrice: i.finalUnitPrice,
        discountRate: exactRate(i.discountRate),
        taxRate: exactRate(i.taxRate),
        lineAmount: amount,
        taxAmount,
        remark: i.remark,
      };
    }
    const p = byId.get(toDbId(i.productId));
    if (!p) throw new BizException(ERR.PRODUCT.NOT_FOUND, productMissingMessage(i.productId));
    return {
      kind: 'standard',
      productId: toDbId(i.productId),
      productName: p.name,
      unitName: (() => {
        const unitName = p.unit?.name ?? null;
        if (unitName == null || unitName.trim() === '') {
          throw new BizException(ERR.VALIDATION.FAILED, `商品 ${p.name} 缺少单位，不能开单`);
        }
        return unitName;
      })(),
      spec: p.spec,
      brandName: p.brand?.name ?? null,
      productCode: p.code,
      searchText: buildItemSearchText({
        name: p.name,
        code: p.code,
        spec: p.spec,
        brandName: p.brand?.name ?? null,
        aliases: splitAliasText(p.aliases),
        unit: p.unit?.name ?? null,
      }),
      preDiscountUnitPrice: i.preDiscountUnitPrice,
      qty: i.qty,
      finalUnitPrice: i.finalUnitPrice,
      discountRate: exactRate(i.discountRate),
      taxRate: exactRate(i.taxRate),
      lineAmount: amount,
      taxAmount,
      remark: i.remark,
    };
  });
}