import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moneyInputSchema } from '../core/money-field.js';

test('moneyInputSchema accepts canonical two-decimal text and rejects extra scale', () => {
  assert.equal(moneyInputSchema().safeParse('12.30').success, true);
  assert.equal(moneyInputSchema().safeParse('12.345').success, false);
});
