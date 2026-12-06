import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isMoneyError, MoneyError, type MoneyErrorCode } from './errors.js';

describe('MoneyError', () => {
  it('carries code, message and context', () => {
    const err = new MoneyError('OUT_OF_RANGE', '超范围', { scale: 2 });
    assert.equal(err.code, 'OUT_OF_RANGE');
    assert.equal(err.message, '超范围');
    assert.deepEqual(err.context, { scale: 2 });
    assert.equal(isMoneyError(err), true);
    assert.equal(isMoneyError(new Error('x')), false);
  });

  it('recognizes only branded instances, not look-alikes', () => {
    assert.equal(
      isMoneyError({ name: 'MoneyError', code: 'OUT_OF_RANGE', message: 'x' }),
      false,
    );
    assert.equal(isMoneyError(Object.create(MoneyError.prototype)), false);
    assert.equal(isMoneyError(null), false);
    assert.equal(isMoneyError('MoneyError'), false);
    assert.deepEqual(Object.keys(new MoneyError('OUT_OF_RANGE', 'x')), [
      'code',
      'context',
      'name',
    ]);
  });

  it('keeps unknown runtime codes for the wire mapping fallback', () => {
    const err = new MoneyError('NOPE' as MoneyErrorCode, 'x');
    assert.equal(err.code, 'NOPE');
    assert.equal(isMoneyError(err), true);
  });
});
