import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ERR,
  FINAL_PRICE_ABOVE_PRE_MESSAGE,
  SALE_ITEM_KIND,
  SALE_ITEMS_MAX,
  type CustomSaleItemInput,
  type StandardSaleItemInput,
} from '@butler/api-contracts';
import { MoneyError } from '@butler/money-kernel';
import { BizException } from '../../common/exceptions/biz.exception.js';
import {
  finalizeSaleLines,
  planSaleLines,
  toSaleItemWriteData,
  type PlannedSaleLines,
  type SaleLineProductSnapshot,
} from './sale-line.js';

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

function snapshot(over: Partial<SaleLineProductSnapshot> = {}): SaleLineProductSnapshot {
  return {
    name: '可乐',
    spec: '500ml',
    code: 'P0007',
    aliases: '肥宅水',
    brandName: '可口可乐',
    unitName: '瓶',
    ...over,
  };
}

describe('planSaleLines（零 IO 预解析、守卫与计价）', () => {
  it('空明细与超过行数上限立即 fail-fast', () => {
    assert.throws(
      () => planSaleLines([]),
      (err: unknown) => err instanceof BizException && err.bizCode === ERR.VALIDATION.FAILED,
    );
    const overLimit = Array.from({ length: SALE_ITEMS_MAX + 1 }, () => customInput());
    assert.throws(
      () => planSaleLines(overLimit),
      (err: unknown) =>
        err instanceof BizException &&
        err.bizCode === ERR.VALIDATION.FAILED &&
        err.bizMessage.includes(String(SALE_ITEMS_MAX)),
    );
  });

  it('纯手打单据返回空 standardProductIds、规范化文本与全部 7 个 canonical 数值字段', () => {
    const planned = planSaleLines([
      customInput({
        name: '  运费  ',
        unit: ' 次 ',
        spec: '  加急  ',
        remark: '   ',
        qty: '2',
        preDiscountUnitPrice: '10',
        finalUnitPrice: '10',
        taxRate: '13',
      }),
    ]);
    assert.deepEqual(planned.standardProductIds, []);
    assert.equal(planned.items.length, 1);
    const entry = planned.items[0];
    assert.equal(entry.kind, SALE_ITEM_KIND.CUSTOM);
    assert.equal(entry.name, '运费');
    assert.equal(entry.unit, '次');
    assert.equal(entry.spec, '加急');
    assert.equal(entry.remark, null);
    assert.deepEqual(entry.pricing, {
      preDiscountUnitPrice: '10.00',
      qty: '2.00',
      finalUnitPrice: '10.00',
      discountRate: '100.00',
      taxRate: '13.00',
      lineAmount: '20.00',
      taxAmount: '2.60',
    });
  });

  it('支持直改折后价（抹零 / 赠品 / 伪造率纠偏）并保留正算成立的手输折扣率', () => {
    const planned = planSaleLines([
      customInput({ preDiscountUnitPrice: '300', discountRate: '33.33', finalUnitPrice: '100', qty: '1' }),
      customInput({ preDiscountUnitPrice: '1000', discountRate: '33.33', finalUnitPrice: '333.33', qty: '2' }),
      customInput({ preDiscountUnitPrice: '100', discountRate: '0', finalUnitPrice: '0', qty: '1' }),
      customInput({ preDiscountUnitPrice: '1', discountRate: '85.5', finalUnitPrice: '0.86', qty: '1' }),
      customInput({ preDiscountUnitPrice: '100', discountRate: '1', finalUnitPrice: '100', qty: '1' }),
      customInput({ preDiscountUnitPrice: '0', discountRate: '80', finalUnitPrice: '0', qty: '1' }),
    ]);
    const lines = finalizeSaleLines(planned, new Map());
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

  it('折后单价高于折前单价立即 fail-fast 且保留精确文案', () => {
    assert.throws(
      () =>
        planSaleLines([
          standardInput({ productId: '1', preDiscountUnitPrice: '100', discountRate: '100', finalUnitPrice: '120' }),
        ]),
      (err: unknown) =>
        err instanceof BizException &&
        err.bizCode === ERR.VALIDATION.FAILED &&
        err.bizMessage === FINAL_PRICE_ABOVE_PRE_MESSAGE,
    );
  });

  it('折前/折后负单价区分文案、非正数量、越界税率带“税率”标签、非法 productId、空白自定义文本与乘积溢出均同步 fail-fast', () => {
    assert.throws(
      () => planSaleLines([customInput({ preDiscountUnitPrice: '-10', finalUnitPrice: '0' })]),
      (err: unknown) =>
        err instanceof BizException &&
        err.bizCode === ERR.VALIDATION.FAILED &&
        err.bizMessage.includes('折前单价'),
    );
    assert.throws(
      () => planSaleLines([customInput({ preDiscountUnitPrice: '10', finalUnitPrice: '-1' })]),
      (err: unknown) =>
        err instanceof BizException &&
        err.bizCode === ERR.VALIDATION.FAILED &&
        err.bizMessage.includes('折后单价'),
    );
    assert.throws(
      () => planSaleLines([customInput({ qty: '0' })]),
      (err: unknown) => err instanceof BizException && err.bizCode === ERR.VALIDATION.FAILED,
    );
    assert.throws(
      () => planSaleLines([customInput({ qty: '-2' })]),
      (err: unknown) => err instanceof BizException && err.bizCode === ERR.VALIDATION.FAILED,
    );
    assert.throws(
      () => planSaleLines([customInput({ taxRate: '120' })]),
      (err: unknown) =>
        err instanceof MoneyError &&
        err.code === 'RATE_OUT_OF_RANGE' &&
        err.message.includes('税率'),
    );
    assert.throws(
      () => planSaleLines([standardInput({ productId: '0' })]),
      (err: unknown) => err instanceof BizException && err.bizCode === ERR.VALIDATION.FAILED,
    );
    assert.throws(
      () => planSaleLines([customInput({ name: '   ' })]),
      (err: unknown) =>
        err instanceof BizException &&
        err.bizCode === ERR.VALIDATION.FAILED &&
        err.bizMessage.includes('名称'),
    );
    assert.throws(
      () => planSaleLines([customInput({ unit: '   ' })]),
      (err: unknown) =>
        err instanceof BizException &&
        err.bizCode === ERR.VALIDATION.FAILED &&
        err.bizMessage.includes('单位'),
    );
    assert.throws(
      () =>
        planSaleLines([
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
    const planned = planSaleLines([
      standardInput({ productId: '7' }),
      customInput(),
      standardInput({ productId: '3' }),
      standardInput({ productId: '7' }),
    ]);
    assert.deepEqual(planned.standardProductIds, [7n, 3n]);
  });
});

describe('finalizeSaleLines（存在性守卫、判重守卫与定稿）', () => {
  it('混合标准行与自定义行保持原序定稿，并生成含别名与品牌的 searchText', () => {
    const planned = planSaleLines([
      customInput({ name: '运费', unit: '次', spec: '跨城', qty: '1', preDiscountUnitPrice: '12', finalUnitPrice: '12', remark: '  代垫  ' }),
      standardInput({ productId: '7', qty: '3', preDiscountUnitPrice: '5', finalUnitPrice: '5', remark: '赠饮' }),
    ]);
    const lines = finalizeSaleLines(planned, new Map([[7n, snapshot()]]));
    assert.equal(lines.length, 2);
    assert.equal(lines[0].kind, SALE_ITEM_KIND.CUSTOM);
    assert.equal(lines[0].productId, null);
    assert.equal(lines[0].productName, '运费');
    assert.equal(lines[0].unitName, '次');
    assert.equal(lines[0].spec, '跨城');
    assert.equal(lines[0].remark, '代垫');
    assert.match(lines[0].searchText, /运费/);
    assert.equal(lines[1].kind, SALE_ITEM_KIND.STANDARD);
    assert.equal(lines[1].productId, 7n);
    assert.equal(lines[1].productName, '可乐');
    assert.equal(lines[1].unitName, '瓶');
    assert.equal(lines[1].brandName, '可口可乐');
    assert.equal(lines[1].productCode, 'P0007');
    assert.equal(lines[1].lineAmount, '15.00');
    assert.equal(lines[1].remark, '赠饮');
    assert.match(lines[1].searchText, /可乐/);
    assert.match(lines[1].searchText, /肥宅水/);
  });

  it('标准商品缺失抛 PRODUCT_NOT_FOUND，且存在性优先于重复判重', () => {
    const missingAndDup = planSaleLines([
      standardInput({ productId: '99' }),
      standardInput({ productId: '7' }),
      standardInput({ productId: '7' }),
    ]);
    assert.throws(
      () => finalizeSaleLines(missingAndDup, new Map([[7n, snapshot()]])),
      (err: unknown) =>
        err instanceof BizException &&
        err.bizCode === ERR.PRODUCT.NOT_FOUND &&
        Array.isArray((err.bizDetails as { missingProductIds?: string[] })?.missingProductIds) &&
        (err.bizDetails as { missingProductIds: string[] }).missingProductIds[0] === '99',
    );
  });

  it('即使外部构造的 PlannedSaleLines 中 standardProductIds 漏项，仍按 items 实际拦截缺失商品', () => {
    const planned = planSaleLines([standardInput({ productId: '88' })]);
    const tampered: PlannedSaleLines = { items: planned.items, standardProductIds: [] };
    assert.throws(
      () => finalizeSaleLines(tampered, new Map()),
      (err: unknown) =>
        err instanceof BizException &&
        err.bizCode === ERR.PRODUCT.NOT_FOUND &&
        (err.bizDetails as { missingProductIds?: string[] })?.missingProductIds?.[0] === '88',
    );
  });

  it('重复标准商品抛 ITEM_PRODUCT_DUPLICATED', () => {
    const dupPlanned = planSaleLines([
      standardInput({ productId: '7' }),
      standardInput({ productId: '7' }),
    ]);
    assert.throws(
      () => finalizeSaleLines(dupPlanned, new Map([[7n, snapshot({ brandName: null })]])),
      (err: unknown) => err instanceof BizException && err.bizCode === ERR.SALE.ITEM_PRODUCT_DUPLICATED,
    );
  });
});

describe('toSaleItemWriteData（纯结构落库投影）', () => {
  it('完整投影标准行与自定义行且剥离判别键 kind', () => {
    const planned = planSaleLines([
      standardInput({ productId: '7', qty: '3', preDiscountUnitPrice: '10', finalUnitPrice: '9.5', discountRate: '95', taxRate: '13', remark: '标品备注' }),
      customInput({ name: '安装费', unit: '次', spec: null, qty: '1', preDiscountUnitPrice: '50', finalUnitPrice: '50', remark: null }),
    ]);
    const [std, custom] = finalizeSaleLines(planned, new Map([[7n, snapshot()]]));
    const stdData = toSaleItemWriteData(std);
    assert.equal('kind' in stdData, false);
    assert.deepEqual(stdData, {
      productId: 7n,
      productName: '可乐',
      unitName: '瓶',
      spec: '500ml',
      brandName: '可口可乐',
      productCode: 'P0007',
      searchText: std.searchText,
      preDiscountUnitPrice: '10.00',
      qty: '3.00',
      finalUnitPrice: '9.50',
      discountRate: '95.00',
      taxRate: '13.00',
      lineAmount: '28.50',
      taxAmount: '3.71',
      remark: '标品备注',
    });

    const customData = toSaleItemWriteData(custom);
    assert.equal('kind' in customData, false);
    assert.deepEqual(customData, {
      productId: null,
      productName: '安装费',
      unitName: '次',
      spec: null,
      brandName: null,
      productCode: null,
      searchText: custom.searchText,
      preDiscountUnitPrice: '50.00',
      qty: '1.00',
      finalUnitPrice: '50.00',
      discountRate: '100.00',
      taxRate: '0.00',
      lineAmount: '50.00',
      taxAmount: '0.00',
      remark: null,
    });
  });
});
