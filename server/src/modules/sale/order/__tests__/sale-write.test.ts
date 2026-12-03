
import { describe, it, test } from 'node:test';
import assert from 'node:assert/strict';
import { ERR, FINAL_PRICE_ABOVE_PRE_MESSAGE, SALE_ITEM_KIND, type CustomSaleItemInput, type StandardSaleItemInput } from '@butler/api-contracts';
import { MoneyError } from '@butler/money-kernel';
import { BizException } from '../../../../common/exceptions/biz.exception.js';
import {
  buildSaleLines,
  saleItemCreateData,
  type CustomPricedSaleLine,
  type PricedSaleLine,
  type StandardPricedSaleLine,
} from '../../sale-shared.js';
import { applyOrderDiscount, computeSaleTotals } from '../sale-write.js';

function standardLine(over: Partial<StandardPricedSaleLine> = {}): StandardPricedSaleLine {
  return {
    kind: SALE_ITEM_KIND.STANDARD,
    productId: 1n,
    productName: '锚点品',
    unitName: '个',
    spec: null,
    brandName: null,
    productCode: 'A-1',
    searchText: '锚点品',
    preDiscountUnitPrice: '10.00',
    qty: '3.00',
    finalUnitPrice: '10.00',
    discountRate: '100.00',
    taxRate: '0.00',
    lineAmount: '30.00',
    taxAmount: '0.00',
    remark: null,
    ...over,
  };
}

function customLine(over: Partial<CustomPricedSaleLine> = {}): CustomPricedSaleLine {
  return {
    kind: SALE_ITEM_KIND.CUSTOM,
    productId: null,
    productName: '手输品',
    unitName: '个',
    spec: null,
    brandName: null,
    productCode: null,
    searchText: '手输品',
    preDiscountUnitPrice: '10.00',
    qty: '3.00',
    finalUnitPrice: '10.00',
    discountRate: '100.00',
    taxRate: '0.00',
    lineAmount: '30.00',
    taxAmount: '0.00',
    remark: null,
    ...over,
  };
}

test('computeSaleTotals：折前价税合计 = Σ(金额+税额)、taxTotal = Σ税额（两位精确）', () => {
  const lines: PricedSaleLine[] = [
    standardLine({ lineAmount: '30.00', taxAmount: '0.00' }),
    standardLine({ lineAmount: '100.00', taxAmount: '13.00' }),
    customLine({ lineAmount: '0.01', taxAmount: '0.00' }),
  ];
  const t = computeSaleTotals(lines);
  assert.deepEqual(t, { gross: '143.01', taxTotal: '13.00' });
});

test('computeSaleTotals：空行集合计为 0.00（add 空参返回 0 的口径锚定）', () => {
  assert.deepEqual(computeSaleTotals([]), { gross: '0.00', taxTotal: '0.00' });
});

test('saleItemCreateData：行 → 落库映射（id 转 bigint、canonical 两位落 qty、比率两位文本）', () => {
  const d = saleItemCreateData(
    standardLine({ productId: 42n, qty: '3', finalUnitPrice: '10', discountRate: '95.00', taxRate: '13.00' }),
  );
  assert.equal(d.productId, 42n);
  assert.equal(d.qty, '3.00');
  assert.equal(d.finalUnitPrice, '10.00');
  assert.equal(d.discountRate, '95.00');
  assert.equal(d.taxRate, '13.00');
  assert.equal(d.lineAmount, '30.00');
});

test('saleItemCreateData：自定义行（productId 空）bigint 位落 null', () => {
  const d = saleItemCreateData(customLine({ searchText: '手输品' }));
  assert.equal(d.productId, null);
  assert.equal(d.productCode, null);
  assert.equal(d.searchText, '手输品');
});

describe('applyOrderDiscount', () => {
  it('零优惠：净额 = 折前，恒等且 canonical 两位', () => {
    const r = applyOrderDiscount('1023.66', '0');
    assert.deepEqual(r, { gross: '1023.66', discount: '0.00', net: '1023.66' });
  });

  it('正常优惠：抹零场景净额落整', () => {
    const r = applyOrderDiscount('1023.66', '0.66');
    assert.equal(r.net, '1023.00');
    assert.equal(r.discount, '0.66');
  });

  it('砍价让利：优惠后净额为应收口径', () => {
    const r = applyOrderDiscount('327.50', '27.50');
    assert.deepEqual(r, { gross: '327.50', discount: '27.50', net: '300.00' });
  });

  it('优惠超折前合计：钳制到收 0 元', () => {
    const r = applyOrderDiscount('100.00', '150');
    assert.deepEqual(r, { gross: '100.00', discount: '100.00', net: '0.00' });
  });

  it('负输入归 0（契约层已拦负数，此处兜底）', () => {
    const r = applyOrderDiscount('100.00', '-5');
    assert.equal(r.discount, '0.00');
    assert.equal(r.net, '100.00');
  });

  it('折前金额为负：显式拒绝，不生成负净额', () => {
    assert.throws(() => applyOrderDiscount('-100.00', '0'), /折前金额不能为负/);
  });

  it('折前为 0：任何优惠钳制为 0', () => {
    const r = applyOrderDiscount('0', '10');
    assert.deepEqual(r, { gross: '0.00', discount: '0.00', net: '0.00' });
  });

  it('超两位小数输入按 half-up 归一到分', () => {
    const r = applyOrderDiscount('100.00', '3.456');
    assert.equal(r.discount, '3.46');
    assert.equal(r.net, '96.54');
  });
});

function customInput(over: Partial<CustomSaleItemInput> = {}): CustomSaleItemInput {
  return {
    kind: SALE_ITEM_KIND.CUSTOM,
    name: '运费',
    unit: '次',
    spec: null,
    qty: '2',
    preDiscountUnitPrice: '10',
    finalUnitPrice: '10',
    discountRate: '100',
    taxRate: '0',
    remark: null,
    ...over,
  };
}

function standardInput(over: Partial<StandardSaleItemInput> = {}): StandardSaleItemInput {
  return {
    kind: SALE_ITEM_KIND.STANDARD,
    productId: '1',
    qty: '2',
    preDiscountUnitPrice: '10',
    finalUnitPrice: '10',
    discountRate: '100',
    taxRate: '0',
    remark: null,
    ...over,
  };
}

describe('buildSaleLines', () => {
  const noopDb = (onQuery?: (ids: bigint[]) => unknown[]) => {
    let queried = false;
    const db = {
      product: {
        findMany: async (args: { where: { id: { in: bigint[] } } }) => {
          queried = true;
          return onQuery ? onQuery(args.where.id.in) : [];
        },
      },
    } as unknown as Parameters<typeof buildSaleLines>[1];
    return { db, wasQueried: () => queried };
  };

  it('空明细数组在查库前 fail-fast', async () => {
    const { db, wasQueried } = noopDb();
    await assert.rejects(
      () => buildSaleLines([], db),
      (err: unknown) => err instanceof BizException && err.bizCode === ERR.VALIDATION.FAILED,
    );
    assert.equal(wasQueried(), false);
  });

  it('纯手打单据不触发商品表查询，且 5 个数值字段全部归一', async () => {
    const { db, wasQueried } = noopDb();
    const lines = await buildSaleLines([customInput({ qty: '2', preDiscountUnitPrice: '10', finalUnitPrice: '10' })], db);
    assert.equal(wasQueried(), false);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].kind, SALE_ITEM_KIND.CUSTOM);
    assert.equal(lines[0].qty, '2.00');
    assert.equal(lines[0].preDiscountUnitPrice, '10.00');
    assert.equal(lines[0].finalUnitPrice, '10.00');
    assert.equal(lines[0].discountRate, '100.00');
    assert.equal(lines[0].taxRate, '0.00');
    assert.equal(lines[0].lineAmount, '20.00');
  });

  it('支持直改折后价（抹零 / 赠品 / 伪造率纠偏）并保留正算成立的手输折扣率', async () => {
    const { db, wasQueried } = noopDb();
    const lines = await buildSaleLines(
      [
        customInput({ preDiscountUnitPrice: '300', discountRate: '33.33', finalUnitPrice: '100', qty: '1' }),
        customInput({ preDiscountUnitPrice: '1000', discountRate: '33.33', finalUnitPrice: '333.33', qty: '2' }),
        customInput({ preDiscountUnitPrice: '100', discountRate: '0', finalUnitPrice: '0', qty: '1' }),
        customInput({ preDiscountUnitPrice: '1', discountRate: '85.5', finalUnitPrice: '0.86', qty: '1' }),
        customInput({ preDiscountUnitPrice: '100', discountRate: '1', finalUnitPrice: '100', qty: '1' }),
        customInput({ preDiscountUnitPrice: '0', discountRate: '80', finalUnitPrice: '0', qty: '1' }),
      ],
      db,
    );
    assert.equal(wasQueried(), false);
    assert.equal(lines[0].finalUnitPrice, '100.00');
    assert.equal(lines[0].discountRate, '33.33');
    assert.equal(lines[0].lineAmount, '100.00');
    assert.equal(lines[1].finalUnitPrice, '333.33');
    assert.equal(lines[1].discountRate, '33.33');
    assert.equal(lines[1].lineAmount, '666.66');
    assert.equal(lines[2].finalUnitPrice, '0.00');
    assert.equal(lines[2].discountRate, '0.00');
    assert.equal(lines[3].finalUnitPrice, '0.86');
    assert.equal(lines[3].discountRate, '85.50');
    assert.equal(lines[4].finalUnitPrice, '100.00');
    assert.equal(lines[4].discountRate, '100.00');
    assert.equal(lines[5].finalUnitPrice, '0.00');
    assert.equal(lines[5].discountRate, '100.00');
  });

  it('折后单价高于折前单价在查库前 fail-fast', async () => {
    const { db, wasQueried } = noopDb();
    await assert.rejects(
      () =>
        buildSaleLines(
          [standardInput({ productId: '1', preDiscountUnitPrice: '100', discountRate: '100', finalUnitPrice: '120' })],
          db,
        ),
      (err: unknown) =>
        err instanceof BizException &&
        err.bizCode === ERR.VALIDATION.FAILED &&
        err.bizMessage === FINAL_PRICE_ABOVE_PRE_MESSAGE,
    );
    assert.equal(wasQueried(), false);
  });

  it('负单价、非正数量、非法 productId 与乘积溢出均在查库前 fail-fast', async () => {
    const { db, wasQueried } = noopDb();
    await assert.rejects(
      () => buildSaleLines([customInput({ preDiscountUnitPrice: '-10', finalUnitPrice: '-10' })], db),
      (err: unknown) => err instanceof BizException && err.bizCode === ERR.VALIDATION.FAILED,
    );
    await assert.rejects(
      () => buildSaleLines([customInput({ qty: '0' })], db),
      (err: unknown) => err instanceof BizException && err.bizCode === ERR.VALIDATION.FAILED,
    );
    await assert.rejects(
      () => buildSaleLines([customInput({ qty: '-2' })], db),
      (err: unknown) => err instanceof BizException && err.bizCode === ERR.VALIDATION.FAILED,
    );
    await assert.rejects(
      () => buildSaleLines([standardInput({ productId: '0' })], db),
      (err: unknown) => err instanceof BizException && err.bizCode === ERR.VALIDATION.FAILED,
    );
    await assert.rejects(
      () =>
        buildSaleLines(
          [standardInput({ productId: '1', preDiscountUnitPrice: '9999999999.99', finalUnitPrice: '9999999999.99', qty: '2' })],
          db,
        ),
      (err: unknown) => err instanceof MoneyError && err.code === 'OUT_OF_RANGE',
    );
    assert.equal(wasQueried(), false);
  });

  it('混合标准行与自定义行保持原序，去重传参给 findMany', async () => {
    let receivedIds: bigint[] = [];
    const { db } = noopDb((ids) => {
      receivedIds = ids;
      return [
        {
          id: 7n,
          name: '可乐',
          spec: '500ml',
          code: 'P0007',
          aliases: '肥宅水',
          brand: { name: '可口可乐' },
          unit: { name: '瓶' },
        },
      ];
    });

    const lines = await buildSaleLines(
      [
        customInput({ name: '运费', unit: '次', qty: '1', preDiscountUnitPrice: '12', finalUnitPrice: '12' }),
        standardInput({ productId: '7', qty: '3', preDiscountUnitPrice: '5', finalUnitPrice: '5' }),
      ],
      db,
    );
    assert.deepEqual(receivedIds, [7n]);
    assert.equal(lines.length, 2);
    assert.equal(lines[0].kind, SALE_ITEM_KIND.CUSTOM);
    assert.equal(lines[0].productName, '运费');
    assert.equal(lines[1].kind, SALE_ITEM_KIND.STANDARD);
    assert.equal(lines[1].productId, 7n);
    assert.equal(lines[1].productName, '可乐');
    assert.equal(lines[1].unitName, '瓶');
    assert.equal(lines[1].lineAmount, '15.00');
  });

  it('标准商品缺失抛 PRODUCT_NOT_FOUND，重复标准商品去重查库后抛 ITEM_PRODUCT_DUPLICATED', async () => {
    const missing = noopDb(() => []);
    await assert.rejects(
      () => buildSaleLines([standardInput({ productId: '99' })], missing.db),
      (err: unknown) =>
        err instanceof BizException &&
        err.bizCode === ERR.PRODUCT.NOT_FOUND &&
        Array.isArray((err.bizDetails as { missingProductIds?: string[] })?.missingProductIds) &&
        (err.bizDetails as { missingProductIds: string[] }).missingProductIds[0] === '99',
    );

    let queriedIds: bigint[] = [];
    const dup = noopDb((ids) => {
      queriedIds = ids;
      return [
        {
          id: 7n,
          name: '可乐',
          spec: '500ml',
          code: 'P0007',
          aliases: null,
          brand: null,
          unit: { name: '瓶' },
        },
      ];
    });
    await assert.rejects(
      () => buildSaleLines([standardInput({ productId: '7' }), standardInput({ productId: '7' })], dup.db),
      (err: unknown) => err instanceof BizException && err.bizCode === ERR.ORDER.ITEM_PRODUCT_DUPLICATED,
    );
    assert.deepEqual(queriedIds, [7n]);
  });
});
