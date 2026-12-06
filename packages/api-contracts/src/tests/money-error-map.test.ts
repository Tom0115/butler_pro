import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { MoneyError, isMoneyError, type MoneyErrorCode } from '@butler/money-kernel';
import { moneyInputSchema } from '../core/money-field.js';
import { ERR } from '../core/errors.js';
import { mapMoneyError } from '../core/money-error-map.js';

const require = createRequire(import.meta.url);

const INTERNAL_MESSAGE = '系统错误，请稍后重试';
const KNOWN_CODES: MoneyErrorCode[] = [
  'INVALID_DECIMAL',
  'INVALID_WEIGHT',
  'OUT_OF_RANGE',
  'SCALE_EXCEEDED',
  'RATE_OUT_OF_RANGE',
  'NEGATIVE_NOT_ALLOWED',
  'RULE_VIOLATION',
  'INVARIANT_VIOLATION',
];
const INTERNAL_CODES = new Set<MoneyErrorCode>(['INVARIANT_VIOLATION']);

describe('money-error-map bridge', () => {
  it('maps OUT_OF_RANGE to MONEY_OUT_OF_RANGE with context and no internal fields', () => {
    const mapped = mapMoneyError(new MoneyError('OUT_OF_RANGE', '超范围', { scale: 2 }));
    assert.ok(mapped);
    assert.equal(mapped.code, ERR.MONEY.OUT_OF_RANGE);
    assert.equal(mapped.message, '超范围');
    assert.equal('diagnostic' in mapped, false);
    assert.deepEqual(mapped.context, { scale: 2 });
  });

  it('maps RULE_VIOLATION to VALIDATION_FAILED, apart from value-range errors', () => {
    const mapped = mapMoneyError(
      new MoneyError('RULE_VIOLATION', '折后单价不能高于折前单价: 120 > 100', {
        preDiscountUnitPrice: '100',
        finalUnitPrice: '120',
      }),
    );
    assert.ok(mapped);
    assert.equal(mapped.code, ERR.VALIDATION.FAILED);
    assert.equal(mapped.message, '折后单价不能高于折前单价: 120 > 100');
    assert.deepEqual(mapped.context, { preDiscountUnitPrice: '100', finalUnitPrice: '120' });
  });

  it('maps input errors to MONEY_INVALID and keeps user message', () => {
    const mapped = mapMoneyError(new MoneyError('INVALID_DECIMAL', '非法数值'));
    assert.ok(mapped);
    assert.equal(mapped.code, ERR.MONEY.INVALID);
    assert.equal(mapped.message, '非法数值');
  });

  it('maps invariant violations to SYSTEM_ERROR with generic message', () => {
    const mapped = mapMoneyError(new MoneyError('INVARIANT_VIOLATION', '分摊守恒校验失败'));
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

  it('recognizes MoneyError thrown by the other kernel build (cjs vs esm)', () => {
    const cjs = require('@butler/money-kernel') as {
      MoneyError: typeof MoneyError;
      isMoneyError: (value: unknown) => boolean;
    };
    assert.notEqual(cjs.MoneyError, MoneyError);
    assert.equal(cjs.isMoneyError(new MoneyError('OUT_OF_RANGE', 'x')), true);
    assert.equal(isMoneyError(new cjs.MoneyError('OUT_OF_RANGE', 'x')), true);
    assert.equal(
      mapMoneyError(new cjs.MoneyError('OUT_OF_RANGE', '另一份产物'))?.code,
      ERR.MONEY.OUT_OF_RANGE,
    );
  });

  it('re-exports input schema', () => {
    assert.equal(moneyInputSchema().safeParse('12.30').success, true);
    assert.equal(moneyInputSchema().safeParse('12.345').success, false);
  });
});
