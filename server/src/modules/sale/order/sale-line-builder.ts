import { Prisma } from '../../../generated/prisma-client/client.js';
import { ERR } from '@butler/api-contracts';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { assertNoDuplicateProductIds } from '../../../common/utils/order-items.js';
import { assertProductsPresent } from '../../../common/utils/product-assert.js';
import { buildItemSearchText, splitAliasText } from '../../../common/utils/search-text.js';
import { lineAmount, taxOf, moneyText } from '../../../common/utils/money.js';
export type PricedSaleLine = {
  kind: 'standard' | 'custom';
  productId: number | null;
  productName: string;
  unitName: string | null;
  spec: string | null;
  brandName: string | null;
  productCode: string | null;
  searchText: string;
  catalogUnitPrice: string | null;
  catalogPurchasePrice: string | null;
  preDiscountUnitPrice: string;
  qty: string;
  finalUnitPrice: string;
  discountRate: number;
  taxRate: number;
  lineAmount: string;
  taxAmount: string;
  remark: string | null;
};

export type SaleLineInput = {
  productId: number | null;
  name: string | null;
  unit: string | null;
  spec: string | null;
  qty: string;
  preDiscountUnitPrice?: string;
  finalUnitPrice: string;
  discountRate: number;
  taxRate: number;
  remark: string | null;
};

export async function buildSaleLines(
  items: SaleLineInput[],
  db: Pick<Prisma.TransactionClient, 'product'>,
): Promise<PricedSaleLine[]> {
  const standard = items.filter((i) => i.productId != null);
  assertNoDuplicateProductIds(standard.map((i) => i.productId as number));
  const products = await db.product.findMany({
    where: { id: { in: standard.map((i) => BigInt(i.productId as number)) } },
    select: {
      id: true,
      name: true,
      salePrice: true,
      purchasePrice: true,
      spec: true,
      code: true,
      aliases: true,
      brand: { select: { name: true } },
      unit: { select: { name: true } },
    },
  });
  assertProductsPresent(
    standard.map((i) => i.productId as number),
    products.map((p) => p.id),
  );
  const byId = new Map(products.map((p) => [p.id, p]));
  return items.map((i) => {
    if (i.preDiscountUnitPrice == null && i.discountRate !== 100) {
      throw new BizException(ERR.VALIDATION.FAILED, '存在折扣但缺少折前成交单价');
    }
    const amount = lineAmount(i.finalUnitPrice, i.qty);
    const taxAmount = moneyText(taxOf(amount, i.taxRate));
    if (i.productId == null) {
      const name = (i.name ?? '').trim();
      if (name === '') throw new BizException(ERR.VALIDATION.FAILED, '自定义商品需填写名称');
      const unitName = (i.unit ?? '').trim() || null;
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
        catalogUnitPrice: null,
        catalogPurchasePrice: null,
        preDiscountUnitPrice: i.preDiscountUnitPrice ?? i.finalUnitPrice,
        qty: i.qty,
        finalUnitPrice: i.finalUnitPrice,
        discountRate: i.discountRate,
        taxRate: i.taxRate,
        lineAmount: moneyText(amount),
        taxAmount,
        remark: i.remark,
      };
    }
    const p = byId.get(BigInt(i.productId));
    if (!p) throw new BizException(ERR.PRODUCT.NOT_FOUND, `商品 ${i.productId} 不存在`);
    return {
      kind: 'standard',
      productId: i.productId,
      productName: p.name,
      unitName: p.unit?.name ?? null,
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
      catalogUnitPrice: moneyText(p.salePrice),
      catalogPurchasePrice: p.purchasePrice != null ? moneyText(p.purchasePrice) : null,
      preDiscountUnitPrice: i.preDiscountUnitPrice ?? i.finalUnitPrice,
      qty: i.qty,
      finalUnitPrice: i.finalUnitPrice,
      discountRate: i.discountRate,
      taxRate: i.taxRate,
      lineAmount: moneyText(amount),
      taxAmount,
      remark: i.remark,
    };
  });
}