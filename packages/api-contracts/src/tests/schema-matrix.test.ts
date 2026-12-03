import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { discountRateInputSchema, moneyInputSchema, nonNegativeQuantityInputSchema, quantityInputSchema, taxRateInputSchema } from '../core/money-field.js';
import { moneyDtoSchema, quantityDtoSchema } from '../core/money-field.js';

type Case = [string, { safeParse: (value: unknown) => { success: boolean } }, unknown, boolean];

const cases: Case[] = [
  ['moneyInput 12.30', moneyInputSchema(), '12.30', true],
  ['moneyInput 0', moneyInputSchema(), '0', true],
  ['moneyInput -0.00', moneyInputSchema(), '-0.00', false],
  ['moneyInput -1.00', moneyInputSchema(), '-1.00', false],
  ['moneyInput 12.345', moneyInputSchema(), '12.345', false],
  ['moneyInput 12.3(number)', moneyInputSchema(), 12.3, false],
  ['quantityInput 1.00', quantityInputSchema(), '1.00', true],
  ['quantityInput -1.00', quantityInputSchema(), '-1.00', true],
  ['quantityInput -0.00', quantityInputSchema(), '-0.00', false],
  ['quantityInput 1.234', quantityInputSchema(), '1.234', false],
  ['nonNegQuantityInput 0', nonNegativeQuantityInputSchema('库存下限'), '0', true],
  ['nonNegQuantityInput 1.5', nonNegativeQuantityInputSchema('库存下限'), '1.5', true],
  ['nonNegQuantityInput -1.00', nonNegativeQuantityInputSchema('库存下限'), '-1.00', false],
  ['nonNegQuantityInput -0.00', nonNegativeQuantityInputSchema('库存下限'), '-0.00', false],
  ['nonNegQuantityInput 1.234', nonNegativeQuantityInputSchema('库存下限'), '1.234', false],
  ['discountRate 88', discountRateInputSchema(), '88', true],
  ['discountRate 27.7', discountRateInputSchema(), '27.7', true],
  ['discountRate 0.01', discountRateInputSchema(), '0.01', true],
  ['discountRate 0', discountRateInputSchema(), '0', true],
  ['discountRate 0.00', discountRateInputSchema(), '0.00', true],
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
  ['quantityDto 1.50', quantityDtoSchema(), '1.50', true],
  ['quantityDto -1.50', quantityDtoSchema(), '-1.50', true],
  ['quantityDto -0.00', quantityDtoSchema(), '-0.00', false],
];

describe('schema sign matrix', () => {
  for (const [name, schema, input, expected] of cases) {
    it(name, () => {
      assert.equal(schema.safeParse(input).success, expected, name);
    });
  }
});
