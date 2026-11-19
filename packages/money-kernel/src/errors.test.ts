import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isMoneyError, MONEY_ERROR_META, MoneyError } from './errors.js';

const CATEGORIES = ['INPUT', 'DOMAIN', 'INTERNAL'];

describe('MoneyError', () => {
  it('derives category from code for every code', () => {
    for (const [code, meta] of Object.entries(MONEY_ERROR_META)) {
      assert.ok(CATEGORIES.includes(meta.category), code + ' 的 category 非法');
      const err = new MoneyError(code as keyof typeof MONEY_ERROR_META, 'x');
      assert.equal(err.category, meta.category);
      assert.equal(err.code, code);
    }
  });

  it('uses a global brand so instanceof survives duplicate module copies', () => {
    const brand = Symbol.for('@butler/money-kernel/MoneyError');
    const forged = { [brand]: true, code: 'OUT_OF_RANGE', category: 'INPUT', message: 'x' };
    assert.equal(forged instanceof MoneyError, true);
    assert.equal(isMoneyError(forged), true);
    assert.equal({} instanceof MoneyError, false);
  });

  it('serializes to JSON with code/category/message/context', () => {
    const err = new MoneyError('OUT_OF_RANGE', '超范围', { scale: 2 });
    assert.deepEqual(err.toJSON(), {
      name: 'MoneyError',
      code: 'OUT_OF_RANGE',
      category: 'INPUT',
      message: '超范围',
      context: { scale: 2 },
    });
  });
});
