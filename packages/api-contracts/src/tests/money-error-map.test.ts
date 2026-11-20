import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MONEY_ERROR_META, MoneyError, moneyInputSchema, type MoneyErrorCode } from '@butler/money-contract';
import { ERR } from '../core/errors.js';
import { mapMoneyError } from '../core/money-error-map.js';

const INTERNAL_MESSAGE = '系统错误，请稍后重试';

describe('money-error-map bridge', () => {
  it('maps OUT_OF_RANGE to MONEY_OUT_OF_RANGE with context and no internal fields', () => {
    const mapped = mapMoneyError(new MoneyError('OUT_OF_RANGE', '超范围', { scale: 2 }));
    assert.ok(mapped);
    assert.equal(mapped.code, ERR.MONEY.OUT_OF_RANGE);
    assert.equal(mapped.category, 'INPUT');
    assert.equal(mapped.message, '超范围');
    assert.equal('diagnostic' in mapped, false);
    assert.deepEqual(mapped.context, { scale: 2 });
  });

  it('maps input errors to MONEY_INVALID and keeps user message', () => {
    const mapped = mapMoneyError(new MoneyError('INVALID_DECIMAL', '非法数值'));
    assert.ok(mapped);
    assert.equal(mapped.code, ERR.MONEY.INVALID);
    assert.equal(mapped.category, 'INPUT');
    assert.equal(mapped.message, '非法数值');
  });

  it('maps division by zero to SYSTEM_ERROR with generic message', () => {
    const mapped = mapMoneyError(new MoneyError('DIVISION_BY_ZERO', '除数为 0'));
    assert.ok(mapped);
    assert.equal(mapped.code, ERR.SYSTEM.ERROR);
    assert.equal(mapped.category, 'INTERNAL');
    assert.equal(mapped.message, INTERNAL_MESSAGE);
    assert.equal('diagnostic' in mapped, false);
  });

  it('maps invariant violation to SYSTEM_ERROR with generic message', () => {
    const mapped = mapMoneyError(new MoneyError('INVARIANT_VIOLATION', '不变量'));
    assert.ok(mapped);
    assert.equal(mapped.code, ERR.SYSTEM.ERROR);
    assert.equal(mapped.category, 'INTERNAL');
    assert.equal(mapped.message, INTERNAL_MESSAGE);
    assert.equal('diagnostic' in mapped, false);
  });

  it('maps every known code (exhaustive table) with consistent category', () => {
    const allowed = [ERR.MONEY.INVALID, ERR.MONEY.OUT_OF_RANGE, ERR.SYSTEM.ERROR];
    for (const code of Object.keys(MONEY_ERROR_META) as MoneyErrorCode[]) {
      const mapped = mapMoneyError(new MoneyError(code, 'x'));
      assert.ok(mapped, code);
      assert.ok(allowed.includes(mapped.code), code + ' -> ' + mapped.code);
      assert.equal(mapped.category, MONEY_ERROR_META[code].category, code + ' category');
      if (mapped.category === 'INTERNAL') assert.equal(mapped.message, INTERNAL_MESSAGE, code + ' message');
      else assert.equal(mapped.message, 'x', code + ' message');
    }
  });

  it('falls back safely for a forged unknown code', () => {
    const forged = {
      [Symbol.for('@butler/money-kernel/MoneyError')]: true,
      code: 'NOPE',
      category: 'INPUT',
      message: 'x',
    };
    const mapped = mapMoneyError(forged);
    assert.ok(mapped);
    assert.equal(mapped.code, ERR.SYSTEM.ERROR);
    assert.equal(mapped.category, 'INTERNAL');
    assert.equal(mapped.message, INTERNAL_MESSAGE);
  });

  it('returns null for non-money errors', () => {
    assert.equal(mapMoneyError(new Error('x')), null);
  });

  it('re-exports input schema', () => {
    assert.equal(moneyInputSchema().safeParse('12.30').success, true);
    assert.equal(moneyInputSchema().safeParse('12.345').success, false);
  });
});
