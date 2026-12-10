import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { MoneyError, isMoneyError, type MoneyErrorCode } from '@butler/money-kernel';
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
const EXPECTED_WIRE: Record<MoneyErrorCode, string> = {
  INVALID_DECIMAL: ERR.MONEY.INVALID,
  INVALID_WEIGHT: ERR.MONEY.INVALID,
  OUT_OF_RANGE: ERR.MONEY.OUT_OF_RANGE,
  SCALE_EXCEEDED: ERR.MONEY.INVALID,
  RATE_OUT_OF_RANGE: ERR.MONEY.INVALID,
  NEGATIVE_NOT_ALLOWED: ERR.MONEY.INVALID,
  RULE_VIOLATION: ERR.VALIDATION.FAILED,
  INVARIANT_VIOLATION: ERR.SYSTEM.ERROR,
};

test('maps OUT_OF_RANGE to MONEY_OUT_OF_RANGE with context and exact key set', () => {
  const mapped = mapMoneyError(new MoneyError('OUT_OF_RANGE', '超范围', { scale: 2 }));
  assert.ok(mapped);
  assert.equal(mapped.code, ERR.MONEY.OUT_OF_RANGE);
  assert.equal(mapped.message, '超范围');
  assert.deepEqual(mapped.context, { scale: 2 });
  assert.deepEqual(Object.keys(mapped).sort(), ['code', 'context', 'message']);
});

test('maps RULE_VIOLATION to VALIDATION_FAILED, apart from value-range errors', () => {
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

test('maps input errors to MONEY_INVALID and keeps user message without context key', () => {
  const mapped = mapMoneyError(new MoneyError('INVALID_DECIMAL', '非法数值'));
  assert.ok(mapped);
  assert.equal(mapped.code, ERR.MONEY.INVALID);
  assert.equal(mapped.message, '非法数值');
  assert.deepEqual(Object.keys(mapped).sort(), ['code', 'message']);
});

test('drops context and swaps generic message on invariant violations', () => {
  const mapped = mapMoneyError(
    new MoneyError('INVARIANT_VIOLATION', '分摊守恒校验失败（内部不变量被破坏）', {
      totalCents: '900',
      remainder: '3',
    }),
  );
  assert.ok(mapped);
  assert.equal(mapped.code, ERR.SYSTEM.ERROR);
  assert.equal(mapped.message, INTERNAL_MESSAGE);
  assert.equal(mapped.context, undefined);
  assert.deepEqual(Object.keys(mapped).sort(), ['code', 'message']);
});

test('maps every known code by the hand-written wire table, hiding internal exits', () => {
  for (const code of KNOWN_CODES) {
    const mapped = mapMoneyError(new MoneyError(code, 'x', { probe: 'ctx' }));
    assert.ok(mapped, code);
    assert.equal(mapped.code, EXPECTED_WIRE[code], code);
    if (EXPECTED_WIRE[code] === ERR.SYSTEM.ERROR) {
      assert.equal(mapped.message, INTERNAL_MESSAGE, code);
      assert.equal(mapped.context, undefined, code);
    } else {
      assert.equal(mapped.message, 'x', code);
      assert.deepEqual(mapped.context, { probe: 'ctx' }, code);
    }
  }
});

test('falls back safely for an unknown code with context dropped', () => {
  const mapped = mapMoneyError(new MoneyError('NOPE' as MoneyErrorCode, 'x', { leak: 1 }));
  assert.ok(mapped);
  assert.equal(mapped.code, ERR.SYSTEM.ERROR);
  assert.equal(mapped.message, INTERNAL_MESSAGE);
  assert.equal(mapped.context, undefined);
});

test('returns null for non-money errors', () => {
  assert.equal(mapMoneyError(new Error('x')), null);
});

test('recognizes MoneyError thrown by the other kernel build (cjs vs esm)', () => {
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
