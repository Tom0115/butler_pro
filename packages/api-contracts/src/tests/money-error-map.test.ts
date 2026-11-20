import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MoneyError, type MoneyErrorCode } from '@butler/money-kernel';
import { moneyInputSchema } from '../core/money-field.js';
import { ERR } from '../core/errors.js';
import { mapMoneyError } from '../core/money-error-map.js';

const INTERNAL_MESSAGE = '系统错误，请稍后重试';
const KNOWN_CODES: MoneyErrorCode[] = [
  'INVALID_DECIMAL',
  'INVALID_WEIGHT',
  'OUT_OF_RANGE',
  'SCALE_EXCEEDED',
  'DIVISION_BY_ZERO',
  'RATE_OUT_OF_RANGE',
  'NEGATIVE_NOT_ALLOWED',
  'INVARIANT_VIOLATION',
];
const INTERNAL_CODES = new Set<MoneyErrorCode>(['DIVISION_BY_ZERO', 'INVARIANT_VIOLATION']);

describe('money-error-map bridge', () => {
  it('maps OUT_OF_RANGE to MONEY_OUT_OF_RANGE with context and no internal fields', () => {
    const mapped = mapMoneyError(new MoneyError('OUT_OF_RANGE', '超范围', { scale: 2 }));
    assert.ok(mapped);
    assert.equal(mapped.code, ERR.MONEY.OUT_OF_RANGE);
    assert.equal(mapped.message, '超范围');
    assert.equal('diagnostic' in mapped, false);
    assert.deepEqual(mapped.context, { scale: 2 });
  });

  it('maps input errors to MONEY_INVALID and keeps user message', () => {
    const mapped = mapMoneyError(new MoneyError('INVALID_DECIMAL', '非法数值'));
    assert.ok(mapped);
    assert.equal(mapped.code, ERR.MONEY.INVALID);
    assert.equal(mapped.message, '非法数值');
  });

  it('maps division by zero to SYSTEM_ERROR with generic message', () => {
    const mapped = mapMoneyError(new MoneyError('DIVISION_BY_ZERO', '除数为 0'));
    assert.ok(mapped);
    assert.equal(mapped.code, ERR.SYSTEM.ERROR);
    assert.equal(mapped.message, INTERNAL_MESSAGE);
    assert.equal('diagnostic' in mapped, false);
  });

  it('maps every known code with INTERNAL-ness deciding the message', () => {
    for (const code of KNOWN_CODES) {
      const mapped = mapMoneyError(new MoneyError(code, 'x'));
      assert.ok(mapped, code);
      if (INTERNAL_CODES.has(code)) {
        assert.equal(mapped.code, ERR.SYSTEM.ERROR, code);
        assert.equal(mapped.message, INTERNAL_MESSAGE, code);
      } else {
        assert.equal(mapped.message, 'x', code);
      }
    }
  });

  it('falls back safely for an unknown code', () => {
    const mapped = mapMoneyError(new MoneyError('NOPE' as MoneyErrorCode, 'x'));
    assert.ok(mapped);
    assert.equal(mapped.code, ERR.SYSTEM.ERROR);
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
