import { describe, it, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ERR,
  FINAL_PRICE_ABOVE_PRE_MESSAGE,
  PRODUCT_STATUS,
  SALE_ITEM_KIND,
  type CustomSaleItemInput,
  type StandardSaleItemInput,
} from '@butler/api-contracts';
import { MoneyError } from '@butler/money-kernel';
import { BizException } from '../../common/exceptions/biz.exception.js';
import {
  assembleSaleLines,
  loadSaleProductSnapshots,
  prepareSaleLines,
  toSaleItemCreateData,
  type CustomPricedSaleLine,
  type SaleProductSnapshot,
  type StandardPricedSaleLine,
} from './sale-line.js';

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

function snapshot(over: Partial<SaleProductSnapshot> = {}): SaleProductSnapshot {
  return {
    id: 7n,
    name: '可乐',
    spec: '500ml',
    code: 'P0007',
    aliases: '肥宅水',
    status: PRODUCT_STATUS.ENABLED,
    brandName: '可口可乐',
    unitName: '瓶',
    ...over,
  };
}

test('toSaleItemCreateData：行 → 落库映射（id 转 bigint、canonical 两位落 qty、比率两位文本）', () => {
  const d = toSaleItemCreateData(
    standardLine({ productId: 42n, qty: '3', finalUnitPrice: '10', discountRate: '95.00', taxRate: '13.00' }),
  );
  assert.equal(d.productId, 42n);
  assert.equal(d.qty, '3.00');
  assert.equal(d.finalUnitPrice, '10.00');
  assert.equal(d.discountRate, '95.00');
  assert.equal(d.taxRate, '13.00');
  assert.equal(d.lineAmount, '30.00');
});

test('toSaleItemCreateData：自定义行（productId 空）bigint 位落 null', () => {
  const d = toSaleItemCreateData(customLine({ searchText: '手输品' }));
  assert.equal(d.productId, null);
  assert.equal(d.productCode, null);
  assert.equal(d.searchText, '手输品');
});

describe('prepareSaleLines（纯同步预解析与计价）', () => {
  it('空明细数组立即 fail-fast', () => {
    assert.throws(
      () => prepareSaleLines([]),
      (err: unknown) => err instanceof BizException && err.bizCode === ERR.VALIDATION.FAILED,
    );
  });

  it('纯手打单据返回空 standardProductIds 且 5 个数值字段全部归一', () => {
    const prepared = prepareSaleLines([
      customInput({ qty: '2', preDiscountUnitPrice: '10', finalUnitPrice: '10' }),
    ]);
    assert.deepEqual(prepared.standardProductIds, []);
    const lines = assembleSaleLines(prepared, new Map());
    assert.equal(lines.length, 1);
    assert.equal(lines[0].kind, SALE_ITEM_KIND.CUSTOM);
    assert.equal(lines[0].qty, '2.00');
    assert.equal(lines[0].preDiscountUnitPrice, '10.00');
    assert.equal(lines[0].finalUnitPrice, '10.00');
    assert.equal(lines[0].discountRate, '100.00');
    assert.equal(lines[0].taxRate, '0.00');
    assert.equal(lines[0].lineAmount, '20.00');
  });

  it('支持直改折后价（抹零 / 赠品 / 伪造率纠偏）并保留正算成立的手输折扣率', () => {
    const prepared = prepareSaleLines([
      customInput({ preDiscountUnitPrice: '300', discountRate: '33.33', finalUnitPrice: '100', qty: '1' }),
      customInput({ preDiscountUnitPrice: '1000', discountRate: '33.33', finalUnitPrice: '333.33', qty: '2' }),
      customInput({ preDiscountUnitPrice: '100', discountRate: '0', finalUnitPrice: '0', qty: '1' }),
      customInput({ preDiscountUnitPrice: '1', discountRate: '85.5', finalUnitPrice: '0.86', qty: '1' }),
      customInput({ preDiscountUnitPrice: '100', discountRate: '1', finalUnitPrice: '100', qty: '1' }),
      customInput({ preDiscountUnitPrice: '0', discountRate: '80', finalUnitPrice: '0', qty: '1' }),
    ]);
    const lines = assembleSaleLines(prepared, new Map());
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

  it('折后单价高于折前单价立即 fail-fast', () => {
    assert.throws(
      () =>
        prepareSaleLines([
          standardInput({ productId: '1', preDiscountUnitPrice: '100', discountRate: '100', finalUnitPrice: '120' }),
        ]),
      (err: unknown) =>
        err instanceof BizException &&
        err.bizCode === ERR.VALIDATION.FAILED &&
        err.bizMessage === FINAL_PRICE_ABOVE_PRE_MESSAGE,
    );
  });

  it('负单价、非正数量、非法 productId 与乘积溢出均同步 fail-fast', () => {
    assert.throws(
      () => prepareSaleLines([customInput({ preDiscountUnitPrice: '-10', finalUnitPrice: '-10' })]),
      (err: unknown) => err instanceof BizException && err.bizCode === ERR.VALIDATION.FAILED,
    );
    assert.throws(
      () => prepareSaleLines([customInput({ qty: '0' })]),
      (err: unknown) => err instanceof BizException && err.bizCode === ERR.VALIDATION.FAILED,
    );
    assert.throws(
      () => prepareSaleLines([customInput({ qty: '-2' })]),
      (err: unknown) => err instanceof BizException && err.bizCode === ERR.VALIDATION.FAILED,
    );
    assert.throws(
      () => prepareSaleLines([standardInput({ productId: '0' })]),
      (err: unknown) => err instanceof BizException && err.bizCode === ERR.VALIDATION.FAILED,
    );
    assert.throws(
      () =>
        prepareSaleLines([
          standardInput({
            productId: '1',
            preDiscountUnitPrice: '9999999999.99',
            finalUnitPrice: '9999999999.99',
            qty: '2',
          }),
        ]),
      (err: unknown) => err instanceof MoneyError && err.code === 'OUT_OF_RANGE',
    );
  });

  it('混合行收集去重保序的 standardProductIds', () => {
    const prepared = prepareSaleLines([
      standardInput({ productId: '7' }),
      customInput(),
      standardInput({ productId: '3' }),
      standardInput({ productId: '7' }),
    ]);
    assert.deepEqual(prepared.standardProductIds, [7n, 3n]);
  });
});

describe('loadSaleProductSnapshots（单次查库含 status）', () => {
  it('空 ids 零查库；非空时一次查询带出 status/brandName/unitName 扁平快照', async () => {
    let calls = 0;
    let receivedSelect: Record<string, unknown> | undefined;
    const db = {
      product: {
        findMany: async (args: { where: { id: { in: bigint[] } }; select: Record<string, unknown> }) => {
          calls += 1;
          receivedSelect = args.select;
          return [
            {
              id: 7n,
              name: '可乐',
              spec: '500ml',
              code: 'P0007',
              aliases: '肥宅水',
              status: PRODUCT_STATUS.DISABLED,
              brand: { name: '可口可乐' },
              unit: { name: '瓶' },
            },
          ];
        },
      },
    } as unknown as Parameters<typeof loadSaleProductSnapshots>[0];

    const empty = await loadSaleProductSnapshots(db, []);
    assert.equal(empty.size, 0);
    assert.equal(calls, 0);

    const map = await loadSaleProductSnapshots(db, [7n]);
    assert.equal(calls, 1);
    assert.equal((receivedSelect as Record<string, unknown> | undefined)?.status, true);
    assert.deepEqual(map.get(7n), snapshot({ status: PRODUCT_STATUS.DISABLED }));
  });
});

describe('assembleSaleLines（纯装配与存在性/判重守卫）', () => {
  it('混合标准行与自定义行保持原序装配', () => {
    const prepared = prepareSaleLines([
      customInput({ name: '运费', unit: '次', qty: '1', preDiscountUnitPrice: '12', finalUnitPrice: '12' }),
      standardInput({ productId: '7', qty: '3', preDiscountUnitPrice: '5', finalUnitPrice: '5' }),
    ]);
    const lines = assembleSaleLines(prepared, new Map([[7n, snapshot()]]));
    assert.equal(lines.length, 2);
    assert.equal(lines[0].kind, SALE_ITEM_KIND.CUSTOM);
    assert.equal(lines[0].productName, '运费');
    assert.equal(lines[1].kind, SALE_ITEM_KIND.STANDARD);
    assert.equal(lines[1].productId, 7n);
    assert.equal(lines[1].productName, '可乐');
    assert.equal(lines[1].unitName, '瓶');
    assert.equal(lines[1].lineAmount, '15.00');
  });

  it('标准商品缺失抛 PRODUCT_NOT_FOUND，重复标准商品抛 ITEM_PRODUCT_DUPLICATED', () => {
    const missingPrepared = prepareSaleLines([standardInput({ productId: '99' })]);
    assert.throws(
      () => assembleSaleLines(missingPrepared, new Map()),
      (err: unknown) =>
        err instanceof BizException &&
        err.bizCode === ERR.PRODUCT.NOT_FOUND &&
        Array.isArray((err.bizDetails as { missingProductIds?: string[] })?.missingProductIds) &&
        (err.bizDetails as { missingProductIds: string[] }).missingProductIds[0] === '99',
    );

    const dupPrepared = prepareSaleLines([
      standardInput({ productId: '7' }),
      standardInput({ productId: '7' }),
    ]);
    assert.throws(
      () => assembleSaleLines(dupPrepared, new Map([[7n, snapshot({ brandName: null })]])),
      (err: unknown) => err instanceof BizException && err.bizCode === ERR.SALE.ITEM_PRODUCT_DUPLICATED,
    );
  });
});
