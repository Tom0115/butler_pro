import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { applyOrderDiscount } from './sale-discount.rules.js';

/**
 * 整单优惠结算规则单测（testing.md 分层：纯函数不连库）。
 * 锁的契约：净额口径（totalAmount = 折前 − 优惠）、负输入归 0、超额钳制到折前、canonical 出口。
 */
describe('applyOrderDiscount', () => {
  it('零优惠：净额 = 折前，恒等且 canonical 两位', () => {
    const r = applyOrderDiscount('1023.66', '0');
    assert.deepEqual(r, { gross: '1023.66', discount: '0.00', net: '1023.66' });
  });

  it('正常优惠：抹零场景净额落整', () => {
    const r = applyOrderDiscount('1023.66', '0.66');
    assert.equal(r.net, '1023.00');
    assert.equal(r.discount, '0.66');
  });

  it('砍价让利：优惠后净额为应收口径', () => {
    const r = applyOrderDiscount('327.50', '27.50');
    assert.deepEqual(r, { gross: '327.50', discount: '27.50', net: '300.00' });
  });

  it('优惠超折前合计：钳制到收 0 元', () => {
    const r = applyOrderDiscount('100.00', '150');
    assert.deepEqual(r, { gross: '100.00', discount: '100.00', net: '0.00' });
  });

  it('负输入归 0（契约层已拦负数，此处兜底）', () => {
    const r = applyOrderDiscount('100.00', '-5');
    assert.equal(r.discount, '0.00');
    assert.equal(r.net, '100.00');
  });

  it('折前为 0：任何优惠钳制为 0', () => {
    const r = applyOrderDiscount('0', '10');
    assert.deepEqual(r, { gross: '0.00', discount: '0.00', net: '0.00' });
  });

  it('超两位小数输入按 half-up 归一到分', () => {
    const r = applyOrderDiscount('100.00', '3.456');
    assert.equal(r.discount, '3.46');
    assert.equal(r.net, '96.54');
  });
});
