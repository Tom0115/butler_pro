import { Prisma } from '../../../generated/prisma-client/client.js';
import { ERR } from '@butler/api-contracts';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { assertNoDuplicateProductIds } from '../../../common/utils/order-items.js';
import { assertProductsPresent } from '../../../common/utils/product-assert.js';
import { buildItemSearchText, splitAliasText } from '../../../common/utils/search-text.js';
import { applyDiscountRate, lineAmount, taxOf } from '@butler/money-kernel';
import { money, quantity, rate } from '../../../common/money/index.js';
export type PricedSaleLine = {
  kind: 'standard' | 'custom';
  productId: number | null;
  productName: string;
  unitName: string;
  spec: string | null;
  brandName: string | null;
  productCode: string | null;
  searchText: string;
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
  assertNoDuplicateProductIds(standard.map((i) => i.productId as number));
  const products = await db.product.findMany({
    where: { id: { in: standard.map((i) => BigInt(i.productId as number)) } },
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
    standard.map((i) => i.productId as number),
    products.map((p) => p.id),
  );
  const byId = new Map(products.map((p) => [p.id, p]));
  return items.map((i) => {
    const expectedFinal = applyDiscountRate(money(i.preDiscountUnitPrice), rate(i.discountRate)).toWire();
    if (expectedFinal !== money(i.finalUnitPrice).toWire()) {
      throw new BizException(ERR.VALIDATION.FAILED, '折前价、折扣率、折后价不一致');
    }
    const amount = lineAmount(money(i.finalUnitPrice), quantity(i.qty));
    const taxAmount = taxOf(amount, rate(i.taxRate)).toWire();
    if (i.productId == null) {
      const name = (i.name ?? '').trim();
      if (name === '') throw new BizException(ERR.VALIDATION.FAILED, '自定义商品需填写名称');
      const unitName = (i.unit ?? '').trim();
      if (unitName === '') throw new BizException(ERR.VALIDATION.FAILED, '自定义商品需填写单位');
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
        discountRate: Number(i.discountRate),
        taxRate: Number(i.taxRate),
        lineAmount: amount.toWire(),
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
      discountRate: Number(i.discountRate),
      taxRate: Number(i.taxRate),
      lineAmount: amount.toWire(),
      taxAmount,
      remark: i.remark,
    };
  });
}