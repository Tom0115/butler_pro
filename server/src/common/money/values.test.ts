import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ERR } from '@butler/api-contracts';
import { MoneyError } from '@butler/money-kernel';
import { BizException } from '../exceptions/biz.exception.js';
import { exactNonNegativeMoney, exactNonNegativeQuantity } from './values.js';

describe('exactNonNegativeMoney / exactNonNegativeQuantity', () => {
  it('正数与零（含 -0）归一为 canonical 两位文本', () => {
    assert.equal(exactNonNegativeMoney('12', '零售价'), '12.00');
    assert.equal(exactNonNegativeMoney('0', '零售价'), '0.00');
    assert.equal(exactNonNegativeMoney('-0.00', '零售价'), '0.00');
    assert.equal(exactNonNegativeQuantity('3.5', '期初库存'), '3.50');
    assert.equal(exactNonNegativeQuantity('-0', '期初库存'), '0.00');
  });

  it('负数抛 VALIDATION_FAILED 并带调用方 label', () => {
    assert.throws(
      () => exactNonNegativeMoney('-0.01', '零售价'),
      (err: unknown) =>
        err instanceof BizException &&
        err.bizCode === ERR.VALIDATION.FAILED &&
        err.bizMessage === '零售价不能为负',
    );
    assert.throws(
      () => exactNonNegativeQuantity('-1', '库存下限'),
      (err: unknown) =>
        err instanceof BizException &&
        err.bizCode === ERR.VALIDATION.FAILED &&
        err.bizMessage === '库存下限不能为负',
    );
  });

  it('超两位小数拒静默舍入（透传 SCALE_EXCEEDED）', () => {
    assert.throws(
      () => exactNonNegativeMoney('1.234', '零售价'),
      (err: unknown) => err instanceof MoneyError && err.code === 'SCALE_EXCEEDED',
    );
    assert.throws(
      () => exactNonNegativeQuantity('1.234', '期初库存'),
      (err: unknown) => err instanceof MoneyError && err.code === 'SCALE_EXCEEDED',
    );
  });
});
