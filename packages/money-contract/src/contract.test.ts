import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Money, MoneyError, Quantity, Rate } from '@butler/money-kernel';
import { isMoneyError, toWireViolation } from './wire-errors.js';
import { parseMoney, parseRate, safeParseMoney, safeParseQuantity, safeParseRate, serializeMoney } from './codec.js';
import { discountRateInputSchema, moneyInputSchema, positiveQuantityInputSchema, quantityInputSchema, signedMoneyInputSchema, taxRateInputSchema } from './schemas.js';
import { moneyDtoSchema, positiveQuantityDtoSchema, quantityDtoSchema, rateDtoSchema, signedMoneyDtoSchema } from './dto.js';
import { toMoneyDto, toQuantityDto, toRateDto } from './map.js';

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

describe('dto mapping & messages', () => {
  it('maps value objects to canonical text', () => {
    assert.equal(toMoneyDto(Money.from('12.3')), '12.30');
    assert.equal(toQuantityDto(Quantity.from('1.5')), '1.50');
    assert.equal(toRateDto(Rate.percent('13.5')), '13.50');
  });

  it('supports custom messages', () => {
    const result = moneyDtoSchema('单价必须是规范的两位小数').safeParse('1.2');
    assert.equal(result.success, false);
    if (!result.success) assert.equal(result.error.issues[0]?.message, '单价必须是规范的两位小数');
  });
});

describe('codec', () => {
  it('parses and serializes money', () => {
    assert.equal(serializeMoney(parseMoney('12.3')), '12.30');
  });

  it('parses rate text', () => {
    assert.equal(parseRate('13.5').toWire(), '13.50');
    assert.equal(parseRate('100').toWire(), '100.00');
  });

  it('returns wire violations instead of throwing', () => {
    const scale = safeParseMoney('12.345');
    assert.equal(scale.ok, false);
    if (!scale.ok) assert.equal(scale.error.code, 'SCALE_EXCEEDED');
    const range = safeParseMoney('999999999999.99');
    assert.equal(range.ok, false);
    if (!range.ok) assert.equal(range.error.code, 'OUT_OF_RANGE');
    const invalid = safeParseMoney('abc');
    assert.equal(invalid.ok, false);
    if (!invalid.ok) assert.equal(invalid.error.code, 'INVALID_DECIMAL');
    assert.equal(safeParseQuantity('1.234').ok, false);
    assert.equal(safeParseRate('abc').ok, false);
  });

  it('rejects non-wire inputs (number/object) with INVALID_DECIMAL', () => {
    for (const input of [12, null, undefined, { value: '1.00' }, Money.from('1.00')]) {
      const result = safeParseMoney(input);
      assert.equal(result.ok, false);
      if (!result.ok) {
        assert.equal(result.error.code, 'INVALID_DECIMAL');
        assert.ok(result.error.diagnostic.includes('必须为十进制文本'));
      }
    }
    assert.equal(safeParseRate(13).ok, false);
  });

  it('parse helpers throw MoneyError for programmer misuse', () => {
    assert.throws(() => parseMoney(12 as unknown as string), (e: unknown) => isMoneyError(e));
    assert.throws(() => parseRate('abc'), (e: unknown) => isMoneyError(e));
    assert.throws(() => parseRate(13 as unknown as string), (e: unknown) => isMoneyError(e));
  });

  it('maps MoneyError to wire violation with category and context', () => {
    try {
      Money.from('12.345');
      assert.fail('should throw');
    } catch (error) {
      assert.equal(isMoneyError(error), true);
      if (isMoneyError(error)) {
        const violation = toWireViolation(error);
        assert.equal(violation.code, 'SCALE_EXCEEDED');
        assert.equal(violation.category, 'INPUT');
        assert.equal(violation.message, '金额小数位过多');
        assert.ok(violation.diagnostic.includes('12.345'));
        assert.deepEqual(violation.context, { scale: 2 });
      }
    }
  });

  it('recognizes a branded error from another module copy', () => {
    const forged = {
      [Symbol.for('@butler/money-kernel/MoneyError')]: true,
      code: 'OUT_OF_RANGE',
      category: 'INPUT',
      message: 'x',
    };
    assert.equal(isMoneyError(forged), true);
  });

  it('exposes MoneyError type for consumers', () => {
    assert.equal(typeof MoneyError, 'function');
  });
});
