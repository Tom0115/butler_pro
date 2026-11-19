import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { discountRateInputSchema, moneyInputSchema, positiveQuantityInputSchema, quantityInputSchema, signedMoneyInputSchema, taxRateInputSchema } from './schemas.js';
import { moneyDtoSchema, positiveQuantityDtoSchema, quantityDtoSchema, rateDtoSchema, signedMoneyDtoSchema } from './dto.js';

type Case = [string, { safeParse: (value: unknown) => { success: boolean } }, unknown, boolean];

const cases: Case[] = [
  ['moneyInput 12.30', moneyInputSchema(), '12.30', true],
  ['moneyInput 0', moneyInputSchema(), '0', true],
  ['moneyInput -0.00', moneyInputSchema(), '-0.00', false],
  ['moneyInput -1.00', moneyInputSchema(), '-1.00', false],
  ['moneyInput 12.345', moneyInputSchema(), '12.345', false],
  ['moneyInput 12.3(number)', moneyInputSchema(), 12.3, false],
  ['signedMoneyInput -1.00', signedMoneyInputSchema(), '-1.00', true],
  ['signedMoneyInput 12.30', signedMoneyInputSchema(), '12.30', true],
  ['signedMoneyInput -0.00', signedMoneyInputSchema(), '-0.00', false],
  ['quantityInput 1.00', quantityInputSchema(), '1.00', true],
  ['quantityInput -1.00', quantityInputSchema(), '-1.00', true],
  ['quantityInput -0.00', quantityInputSchema(), '-0.00', false],
  ['quantityInput 1.234', quantityInputSchema(), '1.234', false],
  ['positiveQuantityInput 0', positiveQuantityInputSchema(), '0', true],
  ['positiveQuantityInput 1.00', positiveQuantityInputSchema(), '1.00', true],
  ['positiveQuantityInput -1.00', positiveQuantityInputSchema(), '-1.00', false],
  ['positiveQuantityInput -0.00', positiveQuantityInputSchema(), '-0.00', false],
  ['discountRate 88', discountRateInputSchema(), '88', true],
  ['discountRate 27.7', discountRateInputSchema(), '27.7', true],
  ['discountRate 0.01', discountRateInputSchema(), '0.01', true],
  ['discountRate 0', discountRateInputSchema(), '0', false],
  ['discountRate 100.01', discountRateInputSchema(), '100.01', false],
  ['discountRate -0.00', discountRateInputSchema(), '-0.00', false],
  ['discountRate -1', discountRateInputSchema(), '-1', false],
  ['taxRate 0', taxRateInputSchema(), '0', true],
  ['taxRate 13', taxRateInputSchema(), '13', true],
  ['taxRate 100', taxRateInputSchema(), '100', true],
  ['taxRate 101', taxRateInputSchema(), '101', false],
  ['taxRate -1', taxRateInputSchema(), '-1', false],
  ['taxRate -0.00', taxRateInputSchema(), '-0.00', false],
  ['moneyDto 12.30', moneyDtoSchema(), '12.30', true],
  ['moneyDto 0.00', moneyDtoSchema(), '0.00', true],
  ['moneyDto -0.00', moneyDtoSchema(), '-0.00', false],
  ['moneyDto 12.3', moneyDtoSchema(), '12.3', false],
  ['signedMoneyDto -1.00', signedMoneyDtoSchema(), '-1.00', true],
  ['signedMoneyDto -0.00', signedMoneyDtoSchema(), '-0.00', false],
  ['quantityDto 1.50', quantityDtoSchema(), '1.50', true],
  ['quantityDto -1.50', quantityDtoSchema(), '-1.50', true],
  ['quantityDto -0.00', quantityDtoSchema(), '-0.00', false],
  ['positiveQuantityDto 0.00', positiveQuantityDtoSchema(), '0.00', true],
  ['positiveQuantityDto -1.50', positiveQuantityDtoSchema(), '-1.50', false],
  ['rateDto 13.00', rateDtoSchema(), '13.00', true],
  ['rateDto 100.00', rateDtoSchema(), '100.00', true],
  ['rateDto 13', rateDtoSchema(), '13', false],
  ['rateDto -0.00', rateDtoSchema(), '-0.00', false],
];

describe('schema sign matrix', () => {
  for (const [name, schema, input, expected] of cases) {
    it(name, () => {
      assert.equal(schema.safeParse(input).success, expected, name);
    });
  }
});
