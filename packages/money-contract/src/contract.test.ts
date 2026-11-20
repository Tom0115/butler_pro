import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { discountRateInputSchema, moneyInputSchema, positiveQuantityInputSchema, quantityInputSchema, signedMoneyInputSchema, taxRateInputSchema } from './schemas.js';
import { moneyDtoSchema, positiveQuantityDtoSchema, quantityDtoSchema, rateDtoSchema, signedMoneyDtoSchema } from './dto.js';

describe('input schemas', () => {
  it('validates money text', () => {
    const schema = moneyInputSchema();
    assert.equal(schema.safeParse('12.30').success, true);
    assert.equal(schema.safeParse('12.3').success, true);
    assert.equal(schema.safeParse('0').success, true);
    assert.equal(schema.safeParse('12.345').success, false);
    assert.equal(schema.safeParse('-1.00').success, false);
    assert.equal(schema.safeParse(12.3).success, false);
  });

  it('validates signed money and quantity', () => {
    assert.equal(signedMoneyInputSchema().safeParse('-1.00').success, true);
    assert.equal(signedMoneyInputSchema().safeParse('-0.00').success, false);
    assert.equal(quantityInputSchema().safeParse('0.5').success, true);
    assert.equal(quantityInputSchema().safeParse('-1.00').success, true);
    assert.equal(quantityInputSchema().safeParse('1.234').success, false);
    assert.equal(quantityInputSchema().safeParse('-0.00').success, false);
    assert.equal(quantityInputSchema().safeParse('-1.00').success, true);
    assert.equal(positiveQuantityInputSchema().safeParse('1.00').success, true);
    assert.equal(positiveQuantityInputSchema().safeParse('0').success, true);
    assert.equal(positiveQuantityInputSchema().safeParse('-1.00').success, false);
    assert.equal(positiveQuantityInputSchema().safeParse('-0.00').success, false);
  });

  it('validates rate text', () => {
    const discount = discountRateInputSchema();
    assert.equal(discount.safeParse('88').success, true);
    assert.equal(discount.safeParse('27.7').success, true);
    assert.equal(discount.safeParse('0.01').success, true);
    assert.equal(discount.safeParse('0').success, false);
    assert.equal(discount.safeParse('100.01').success, false);
    assert.equal(discount.safeParse('13.456').success, false);
    assert.equal(discount.safeParse(88).success, false);
    assert.equal(discount.safeParse('-0.00').success, false);

    const tax = taxRateInputSchema();
    assert.equal(tax.safeParse('0').success, true);
    assert.equal(tax.safeParse('13').success, true);
    assert.equal(tax.safeParse('100').success, true);
    assert.equal(tax.safeParse('101').success, false);
    assert.equal(tax.safeParse('-1').success, false);
    assert.equal(tax.safeParse(13).success, false);
    assert.equal(tax.safeParse('-0.00').success, false);
  });
});

describe('dto schemas', () => {
  it('accepts only canonical text', () => {
    assert.equal(moneyDtoSchema().safeParse('12.30').success, true);
    assert.equal(moneyDtoSchema().safeParse('0.00').success, true);
    assert.equal(moneyDtoSchema().safeParse('12.3').success, false);
    assert.equal(moneyDtoSchema().safeParse('-0.00').success, false);
    assert.equal(moneyDtoSchema().safeParse('12.345').success, false);
    assert.equal(signedMoneyDtoSchema().safeParse('-1.00').success, true);
    assert.equal(signedMoneyDtoSchema().safeParse('-0.00').success, false);
    assert.equal(quantityDtoSchema().safeParse('1.50').success, true);
    assert.equal(quantityDtoSchema().safeParse('1.5').success, false);
    assert.equal(positiveQuantityDtoSchema().safeParse('1.50').success, true);
    assert.equal(positiveQuantityDtoSchema().safeParse('-1.50').success, false);
    assert.equal(positiveQuantityDtoSchema().safeParse('-0.00').success, false);
    assert.equal(rateDtoSchema().safeParse('13.00').success, true);
    assert.equal(rateDtoSchema().safeParse('13').success, false);
    assert.equal(rateDtoSchema().safeParse('13.5').success, false);
  });
});

describe('dto messages', () => {
  it('supports custom messages', () => {
    const result = moneyDtoSchema('单价必须是规范的两位小数').safeParse('1.2');
    assert.equal(result.success, false);
    if (!result.success) assert.equal(result.error.issues[0]?.message, '单价必须是规范的两位小数');
  });
});

