import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BizDate, Page, dateString, PageQuerySchema, PageResultSchema } from './endpoint.js';
import {
  Money,
  costDtoSchema,
  discountRateSchema,
  isCanonicalMoneyText,
  isMoneyTextInRange,
  isMoneyTextShape,
  MAX_DISCOUNT_RATE,
  MAX_MONEY_2,
  MAX_MONEY_4,
  MIN_DISCOUNT_RATE,
  moneyDtoSchema,
  moneySchema,
  signedMoneyDtoSchema,
  signedMoneySchema,
} from './money.js';

// 域命名空间收拢（2026-09-06）导出面测试：
// 断言 Money / Page / BizDate 各成员与旧具名导出是同一实现（引用相等），
// 防止收拢时被误包一层或指错；schema 行为正确性由 money.test.ts 守门。

describe('Money 命名空间与旧具名导出同一性', () => {
  it('校验器与值域常量为同一实现', () => {
    assert.equal(Money.isValidShape, isMoneyTextShape);
    assert.equal(Money.isValidRange, isMoneyTextInRange);
    assert.equal(Money.isCanonical, isCanonicalMoneyText);
    assert.equal(Money.maxMoney2, MAX_MONEY_2);
    assert.equal(Money.maxMoney4, MAX_MONEY_4);
    assert.equal(Money.minDiscountRate, MIN_DISCOUNT_RATE);
    assert.equal(Money.maxDiscountRate, MAX_DISCOUNT_RATE);
  });

  it('schema 工厂为同一实现（quantity/quantityDto 直引 signed 版本）', () => {
    assert.equal(Money.schema.input, moneySchema);
    assert.equal(Money.schema.signed, signedMoneySchema);
    assert.equal(Money.schema.quantity, signedMoneySchema);
    assert.equal(Money.schema.discountRate, discountRateSchema);
    assert.equal(Money.schema.dto, moneyDtoSchema);
    assert.equal(Money.schema.signedDto, signedMoneyDtoSchema);
    assert.equal(Money.schema.quantityDto, signedMoneyDtoSchema);
    assert.equal(Money.schema.cost, costDtoSchema);
  });

  it('经命名空间调用行为不变，Money.Scale 类型可用', () => {
    const scale: Money.Scale = 2;
    assert.equal(scale, 2);
    assert.equal(Money.schema.input().parse(12.3), '12.30');
    assert.equal(Money.schema.dto().parse('12.30'), '12.30');
    assert.equal(Money.schema.signedDto().parse('-3.25'), '-3.25');
    assert.equal(Money.schema.cost().parse('1.2345'), '1.2345');
    assert.equal(Money.isValidShape('1.00', 2 as Money.Scale), true);
    assert.equal(Money.isCanonical(Money.maxMoney2, 2), true);
    assert.throws(() => Money.schema.dto().parse(12.3));
  });
});

describe('Page / BizDate 命名空间与旧具名导出同一性', () => {
  it('Page.schema 与旧导出同一实现，Page.Query 类型可用', () => {
    assert.equal(Page.schema.query, PageQuerySchema);
    assert.equal(Page.schema.result, PageResultSchema);
    const query: Page.Query = Page.schema.query.parse({ page: '2', pageSize: '50' });
    assert.deepEqual(query, { page: 2, pageSize: 50 });
    assert.deepEqual(Page.schema.query.parse({}), { page: 1, pageSize: 20 });
    const result = Page.schema.result(moneyDtoSchema()).parse({ list: ['12.30'], total: 1 });
    assert.deepEqual(result, { list: ['12.30'], total: 1 });
    assert.throws(() => Page.schema.result(moneyDtoSchema()).parse({ list: [12.3], total: 1 }));
  });

  it('BizDate.date 与旧导出同一实现，行为不变', () => {
    assert.equal(BizDate.date, dateString);
    assert.equal(BizDate.date.parse('2026-09-06'), '2026-09-06');
    assert.throws(() => BizDate.date.parse('2026/09/06'));
  });
});
