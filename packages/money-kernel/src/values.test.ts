import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  cmpDecimal,
  equalsDecimal,
  exactMoney,
  exactMoneyNullable,
  exactQuantity,
  exactQuantityNullable,
  isNegDecimal,
  isZeroDecimal,
  exactRate,
  negateQuantity,
  nonNegativeMoney,
  nonNegativeQuantity,
  roundMoney,
  subMoney,
  sumMoney,
  sumQuantity,
} from './values.js';
import { MoneyDecimal } from './decimal.js';
import { MoneyError } from './errors.js';

function throwsCode(code: string, fn: () => unknown): void {
  assert.throws(fn, (e: unknown) => e instanceof MoneyError && e.code === code);
}

describe('exactMoney', () => {
  it('canonicalizes valid text without rounding', () => {
    assert.equal(exactMoney('12.3'), '12.30');
    assert.equal(exactMoney('12'), '12.00');
    assert.equal(exactMoney('9999999999.99'), '9999999999.99');
    assert.equal(exactMoney('-5.00'), '-5.00');
  });

  it('normalizes negative zero', () => {
    assert.equal(exactMoney('-0.00'), '0.00');
    assert.equal(exactMoney('-0'), '0.00');
  });

  it('rejects extra decimals instead of silent rounding', () => {
    throwsCode('SCALE_EXCEEDED', () => exactMoney('12.345'));
  });

  it('rejects out-of-magnitude values', () => {
    throwsCode('OUT_OF_RANGE', () => exactMoney('999999999999.99'));
    throwsCode('OUT_OF_RANGE', () => exactMoney('-999999999999.99'));
  });

  it('rejects number input', () => {
    throwsCode('INVALID_DECIMAL', () => exactMoney(12.3 as never));
  });
});

describe('roundMoney', () => {
  it('rounds half-up to two decimals', () => {
    assert.equal(roundMoney('12.345'), '12.35');
    assert.equal(roundMoney('-1.005'), '-1.01');
    assert.equal(roundMoney('0.005'), '0.01');
    assert.equal(roundMoney('12'), '12.00');
  });

  it('rejects values exceeding magnitude after rounding', () => {
    throwsCode('OUT_OF_RANGE', () => roundMoney('9999999999.995'));
  });
});

describe('exactMoneyNullable / exactQuantityNullable', () => {
  it('passes null through as null', () => {
    assert.equal(exactMoneyNullable(null), null);
    assert.equal(exactQuantityNullable(null), null);
  });

  it('canonicalizes non-null values with the same rules as the base functions', () => {
    assert.equal(exactMoneyNullable('12.3'), '12.30');
    assert.equal(exactMoneyNullable('-0'), '0.00');
    assert.equal(exactMoneyNullable(new MoneyDecimal('12.3')), '12.30');
    assert.equal(exactQuantityNullable('0.5'), '0.50');
    assert.equal(exactQuantityNullable('-3'), '-3.00');
    assert.equal(exactQuantityNullable(new MoneyDecimal('-0.00')), '0.00');
  });

  it('rejects invalid input with the same error codes as the base functions', () => {
    throwsCode('SCALE_EXCEEDED', () => exactMoneyNullable('12.345'));
    throwsCode('OUT_OF_RANGE', () => exactMoneyNullable('999999999999.99'));
    throwsCode('INVALID_DECIMAL', () => exactMoneyNullable(12.3 as never));
    throwsCode('SCALE_EXCEEDED', () => exactQuantityNullable('1.234'));
    throwsCode('OUT_OF_RANGE', () => exactQuantityNullable('999999999999.99'));
    throwsCode('INVALID_DECIMAL', () => exactQuantityNullable(undefined as never));
  });
});

describe('quantity', () => {
  it('keeps negative values and normalizes negative zero', () => {
    assert.equal(exactQuantity('-3.50'), '-3.50');
    assert.equal(exactQuantity('-0.00'), '0.00');
    throwsCode('OUT_OF_RANGE', () => exactQuantity('999999999999.99'));
  });
});

describe('sumMoney / sumQuantity', () => {
  it('sums exactly and returns canonical text', () => {
    assert.equal(sumMoney([]), '0.00');
    assert.equal(sumMoney(['1.10', '2.20']), '3.30');
    assert.equal(sumMoney(['-1.00', '0.50']), '-0.50');
    assert.equal(sumQuantity(['0.5', '2.25']), '2.75');
  });

  it('validates every element', () => {
    throwsCode('SCALE_EXCEEDED', () => sumMoney(['1.00', '2.345']));
    throwsCode('OUT_OF_RANGE', () => sumQuantity(['9999999999.99', '0.01']));
  });
});

describe('subMoney / negateQuantity', () => {
  it('subtracts money and negates quantity', () => {
    assert.equal(subMoney('3.30', '0.30'), '3.00');
    assert.equal(subMoney('1.00', '3.00'), '-2.00');
    assert.equal(negateQuantity('3.5'), '-3.50');
    assert.equal(negateQuantity('-2'), '2.00');
  });

  it('negateQuantity normalizes negative zero and rejects extra scale', () => {
    assert.equal(negateQuantity('0'), '0.00');
    assert.equal(negateQuantity('0.00'), '0.00');
    assert.equal(negateQuantity('-0.00'), '0.00');
    throwsCode('SCALE_EXCEEDED', () => negateQuantity('1.234'));
  });

  it('negateQuantity accepts Decimal instances and rejects invalid input', () => {
    assert.equal(negateQuantity(new MoneyDecimal('1.25')), '-1.25');
    throwsCode('INVALID_DECIMAL', () => negateQuantity(3 as unknown as string));
  });
});

describe('cmpDecimal / equalsDecimal / isNegDecimal / isZeroDecimal', () => {
  it('orders and compares numerically, not by text', () => {
    assert.equal(cmpDecimal('1.00', '2.00'), -1);
    assert.equal(cmpDecimal('2.00', '1.00'), 1);
    assert.equal(cmpDecimal('1.00', '1.00'), 0);
    assert.equal(cmpDecimal('0.1', '0.10'), 0);
    assert.equal(equalsDecimal('3', '3.00'), true);
    assert.equal(equalsDecimal('20.0', '20.00'), true);
    assert.equal(equalsDecimal('0', '-0'), true);
    assert.equal(equalsDecimal('3', '4'), false);
    assert.equal(equalsDecimal('3.01', '3.001'), false);
  });

  it('equalsDecimal accepts same-value Decimal instances', () => {
    assert.equal(equalsDecimal(new MoneyDecimal('5'), '5.000'), true);
  });

  it('comparison primitives reject number and invalid input', () => {
    assert.throws(
      () => equalsDecimal(3 as unknown as string, '3'),
      (e: unknown) => e instanceof MoneyError && e.code === 'INVALID_DECIMAL',
    );
    assert.throws(() => equalsDecimal('1e3', '1000'), MoneyError);
    assert.throws(() => equalsDecimal(null as unknown as string, '3'), MoneyError);
    assert.throws(() => cmpDecimal(1 as unknown as string, '1'), MoneyError);
  });

  it('predicate family uses value semantics for negative zero', () => {
    assert.equal(isNegDecimal('-0.01'), true);
    assert.equal(isNegDecimal('0.00'), false);
    assert.equal(isNegDecimal('-0'), false);
    assert.equal(isNegDecimal('-0.00'), false);
    assert.equal(isNegDecimal('5'), false);
    assert.equal(isZeroDecimal('0'), true);
    assert.equal(isZeroDecimal('0.00'), true);
    assert.equal(isZeroDecimal('-0.00'), true);
    assert.equal(isZeroDecimal('0.01'), false);
    assert.equal(isZeroDecimal('-3'), false);
  });

  it('isZeroDecimal rejects invalid input with MoneyError', () => {
    throwsCode('INVALID_DECIMAL', () => isZeroDecimal('abc'));
    throwsCode('INVALID_DECIMAL', () => isZeroDecimal(0 as unknown as string));
  });
});

describe('nonNegativeMoney / nonNegativeQuantity', () => {
  it('严格门直通：canonical 输出与 exactMoney/exactQuantity 同口径', () => {
    assert.equal(nonNegativeMoney('12.3', '金额', 'v'), '12.30');
    assert.equal(nonNegativeMoney('0', '金额', 'v'), '0.00');
    assert.equal(nonNegativeMoney('9999999999.99', '金额', 'v'), '9999999999.99');
    assert.equal(nonNegativeQuantity('0.5', '数量', 'v'), '0.50');
    assert.equal(nonNegativeQuantity('9999999999.99', '数量', 'v'), '9999999999.99');
  });

  it('负值抛 NEGATIVE_NOT_ALLOWED：label 进文案、field 进错误上下文', () => {
    assert.throws(
      () => nonNegativeMoney('-1.00', '零售价', 'salePrice'),
      (e: unknown) => {
        if (!(e instanceof MoneyError) || e.code !== 'NEGATIVE_NOT_ALLOWED') return false;
        assert.equal(e.message, '零售价不能为负: -1.00');
        assert.deepEqual(e.context, { salePrice: '-1.00' });
        return true;
      },
    );
    assert.throws(
      () => nonNegativeQuantity('-2', '库存下限', 'minStock'),
      (e: unknown) => {
        if (!(e instanceof MoneyError) || e.code !== 'NEGATIVE_NOT_ALLOWED') return false;
        assert.equal(e.message, '库存下限不能为负: -2.00');
        assert.deepEqual(e.context, { minStock: '-2.00' });
        return true;
      },
    );
  });

  it('-0.00 值为零不判负（guardMax 归一先行），不出负零出口', () => {
    assert.equal(nonNegativeMoney('-0.00', '金额', 'v'), '0.00');
    assert.equal(nonNegativeQuantity('-0.00', '数量', 'v'), '0.00');
  });

  it('严格性不放松：超位拒 SCALE_EXCEEDED、超量级拒 OUT_OF_RANGE、number 拒 INVALID_DECIMAL', () => {
    throwsCode('SCALE_EXCEEDED', () => nonNegativeMoney('1.234', '金额', 'v'));
    throwsCode('OUT_OF_RANGE', () => nonNegativeMoney('999999999999.99', '金额', 'v'));
    throwsCode('INVALID_DECIMAL', () => nonNegativeMoney(1 as never, '金额', 'v'));
    throwsCode('SCALE_EXCEEDED', () => nonNegativeQuantity('1.234', '数量', 'v'));
    throwsCode('OUT_OF_RANGE', () => nonNegativeQuantity('-999999999999.99', '数量', 'v'));
    throwsCode('INVALID_DECIMAL', () => nonNegativeQuantity(null as never, '数量', 'v'));
  });
});

describe('exactRate', () => {
  it('canonicalizes percent text within 0-100', () => {
    assert.equal(exactRate('13'), '13.00');
    assert.equal(exactRate('13.5'), '13.50');
    assert.equal(exactRate('0'), '0.00');
    assert.equal(exactRate('100'), '100.00');
  });

  it('rejects out-of-range and extra decimals', () => {
    throwsCode('RATE_OUT_OF_RANGE', () => exactRate('100.01'));
    throwsCode('RATE_OUT_OF_RANGE', () => exactRate('-1'));
    throwsCode('SCALE_EXCEEDED', () => exactRate('13.456'));
  });
});
