import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MONEY_ERROR_META, MoneyError, moneyInputSchema, type MoneyErrorCode } from '@butler/money-contract';
import { ERR } from '../core/errors.js';
import { mapMoneyError } from '../core/money-wire.js';

describe('money-wire bridge', () => {
  it('maps OUT_OF_RANGE to MONEY_OUT_OF_RANGE', () => {
    const mapped = mapMoneyError(new MoneyError('OUT_OF_RANGE', '超范围', { scale: 2 }));
    assert.ok(mapped);
    assert.equal(mapped.code, ERR.MONEY.OUT_OF_RANGE);
    assert.equal(mapped.status, 400);
    assert.equal(mapped.category, 'INPUT');
    assert.deepEqual(mapped.context, { scale: 2 });
  });

  it('maps input errors to MONEY_INVALID', () => {
    const mapped = mapMoneyError(new MoneyError('INVALID_DECIMAL', '非法数值'));
    assert.ok(mapped);
    assert.equal(mapped.code, ERR.MONEY.INVALID);
    assert.equal(mapped.status, 400);
  });

  it('maps division by zero to SYSTEM_ERROR', () => {
    const mapped = mapMoneyError(new MoneyError('DIVISION_BY_ZERO', '除数为 0'));
    assert.ok(mapped);
    assert.equal(mapped.code, ERR.SYSTEM.ERROR);
    assert.equal(mapped.status, 500);
  });

  it('maps every known code (exhaustive table)', () => {
    const allowed = [ERR.MONEY.INVALID, ERR.MONEY.OUT_OF_RANGE, ERR.SYSTEM.ERROR];
    for (const code of Object.keys(MONEY_ERROR_META) as MoneyErrorCode[]) {
      const mapped = mapMoneyError(new MoneyError(code, 'x'));
      assert.ok(mapped, code);
      assert.ok(allowed.includes(mapped.code), code + ' -> ' + mapped.code);
      assert.ok(mapped.status === 400 || mapped.status === 500, code + ' status');
    }
  });

  it('maps invariant violation to SYSTEM_ERROR', () => {
    const mapped = mapMoneyError(new MoneyError('INVARIANT_VIOLATION', '不变量'));
    assert.ok(mapped);
    assert.equal(mapped.code, ERR.SYSTEM.ERROR);
    assert.equal(mapped.status, 500);
    assert.equal(mapped.category, 'INTERNAL');
  });

  it('returns null for non-money errors', () => {
    assert.equal(mapMoneyError(new Error('x')), null);
  });

  it('re-exports input schema', () => {
    assert.equal(moneyInputSchema().safeParse('12.30').success, true);
    assert.equal(moneyInputSchema().safeParse('12.345').success, false);
  });
});
