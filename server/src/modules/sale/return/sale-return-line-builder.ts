import { Prisma } from '../../../generated/prisma-client/client.js';
import { ERR } from '@butler/api-contracts';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { assertNoDuplicateProductIds } from '../../../common/utils/order-items.js';
import { assertProductsPresent } from '../../../common/utils/product-assert.js';
import { buildItemSearchText, splitAliasText } from '../../../common/utils/search-text.js';
import { applyDiscountRate, lineAmount, taxOf } from '@butler/money-kernel';
import { money, quantity, quantityWire, rate } from '../../../common/money/index.js';

export interface ReturnLine {
  productId: number | null;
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
  const stdIds = items.map((i) => i.productId).filter((v): v is number => v != null);
  assertNoDuplicateProductIds(stdIds);
  const products = await db.product.findMany({
    where: { id: { in: stdIds.map((v) => BigInt(v)) } },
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
    const expectedFinal = applyDiscountRate(money(i.preDiscountUnitPrice), rate(i.discountRate)).toWire();
    if (expectedFinal !== money(i.finalUnitPrice).toWire()) {
      throw new BizException(ERR.VALIDATION.FAILED, '折前价、折扣率、折后价不一致');
    }
    const amount = lineAmount(money(i.finalUnitPrice), quantity(i.qty));
    const taxAmount = taxOf(amount, rate(i.taxRate)).toWire();
    const qty = quantityWire(i.qty);
    const preDiscountUnitPrice = money(i.preDiscountUnitPrice).toWire();
    const finalUnitPrice = money(i.finalUnitPrice).toWire();
    const taxRate = rate(i.taxRate).toWire();
    const discountRate = rate(i.discountRate).toWire();
    if (i.productId == null) {
      const name = (i.name ?? '').trim();
      const unitName = i.unit?.trim() || '';
      if (unitName === '') throw new BizException(ERR.VALIDATION.FAILED, '自定义商品需填写单位');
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
        lineAmount: amount.toWire(),
        taxAmount,
        remark: i.remark?.trim() || null,
      };
    }
    const p = byId.get(BigInt(i.productId));
    if (!p) throw new BizException(ERR.PRODUCT.NOT_FOUND, `商品 ${i.productId} 不存在`);
    return {
      productId: i.productId,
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
      lineAmount: amount.toWire(),
      taxAmount,
      remark: i.remark?.trim() || null,
    };
  });
}

export function mergeQtyByProduct(lines: ReturnLine[]): Map<number, string> {
  const m = new Map<number, ReturnType<typeof quantity>>();
  for (const line of lines) {
    if (line.productId == null) continue;
    const current = m.get(line.productId);
    m.set(line.productId, current ? current.plus(quantity(line.qty)) : quantity(line.qty));
  }
  return new Map([...m.entries()].map(([productId, qty]) => [productId, qty.toWire()]));
}