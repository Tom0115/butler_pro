import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { toCapitalAmount } from './capital';

describe('toCapitalAmount 人民币大写', () => {
  it('规范示例', () => {
    assert.equal(toCapitalAmount('1234.56'), '壹仟贰佰叁拾肆元伍角陆分');
    assert.equal(toCapitalAmount('100'), '壹佰元整');
    assert.equal(toCapitalAmount('10000001'), '壹仟万零壹元整');
    assert.equal(toCapitalAmount('0.5'), '零元伍角整');
    assert.equal(toCapitalAmount('0.05'), '零元零伍分');
    assert.equal(toCapitalAmount('0'), '零元整');
    assert.equal(toCapitalAmount('0.50'), '零元伍角整');
    assert.equal(toCapitalAmount('10.05'), '壹拾元零伍分');
    assert.equal(toCapitalAmount('1000000000000'), '壹兆元整');
    assert.equal(toCapitalAmount('9999999999.99'), '玖拾玖亿玖仟玖佰玖拾玖万玖仟玖佰玖拾玖元玖角玖分');
  });

  it('number 入参与文本同口径，half-up 到分', () => {
    assert.equal(toCapitalAmount(1234.56), '壹仟贰佰叁拾肆元伍角陆分');
    assert.equal(toCapitalAmount(0.1 + 0.2), '零元叁角整');
    assert.equal(toCapitalAmount(100), '壹佰元整');
    assert.equal(toCapitalAmount('1.005'), '壹元零壹分');
    assert.equal(toCapitalAmount('1000.4'), '壹仟元肆角整');
  });

  it('负数加「负」前缀；舍入到零的负数不带「负」', () => {
    assert.equal(toCapitalAmount('-1234.56'), '负壹仟贰佰叁拾肆元伍角陆分');
    assert.equal(toCapitalAmount('-0.05'), '负零元零伍分');
    assert.equal(toCapitalAmount('-0.004'), '零元整');
  });

  it('非法入参抛 RangeError，打印文书不输出错的大写', () => {
    assert.throws(() => toCapitalAmount('abc'), RangeError);
    assert.throws(() => toCapitalAmount(''), RangeError);
    assert.throws(() => toCapitalAmount('1e3'), RangeError);
    assert.throws(() => toCapitalAmount(' 1.00 '), RangeError);
    assert.throws(() => toCapitalAmount(Number.NaN), RangeError);
    assert.throws(() => toCapitalAmount(Number.POSITIVE_INFINITY), RangeError);
  });
});
