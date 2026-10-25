// 改价正数校验回归锁（2026-10-25 改 Number 浮点判定为 money-core Decimal）：
// 关键锁的不是"0 被拒"而是"垃圾输入不炸"——zod v4 链式 refine 前道失败不短路，
// dec() 对非金额文本抛 MoneyError，若裸用会把 VALIDATION_FAILED 炸成 500。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ProductUpdatePriceSchema } from './product/product.js';

const parse = (input: unknown) => ProductUpdatePriceSchema.safeParse(input);

test('改价：零值各形态拒绝，报「价格必须大于 0」', () => {
  for (const v of ['0', '0.0', '0.00', '00.00']) {
    const r = parse({ id: 1, salePrice: v });
    assert.equal(r.success, false, `${v} 应被拒绝`);
    assert.ok(!r.success && r.error.issues.some((i) => i.message === '价格必须大于 0'));
  }
});

test('改价：正数文本通过', () => {
  for (const v of ['0.01', '5', '12.3', '9999999999.99']) {
    assert.equal(parse({ id: 1, salePrice: v }).success, true, `${v} 应通过`);
  }
});

test('改价：负数拒绝（金额不能为负，前道防线）', () => {
  const r = parse({ id: 1, salePrice: '-5' });
  assert.ok(!r.success && r.error.issues.some((i) => i.message === '金额不能为负'));
});

test('改价：垃圾文本 safeParse 不抛（refine 全函数锁，防 500 回归）', () => {
  for (const v of ['abc', '', '1e3', 'NaN', 'Infinity']) {
    let threw = false;
    let ok = true;
    try {
      ok = parse({ id: 1, salePrice: v }).success;
    } catch {
      threw = true;
    }
    assert.equal(threw, false, `${v} 不得让 safeParse 抛异常`);
    assert.equal(ok, false, `${v} 应判失败`);
  }
});

test('改价：number 类型拒绝；两价都缺报「请填写新价格」', () => {
  assert.ok(!parse({ id: 1, salePrice: 5 }).success);
  const r = parse({ id: 1 });
  assert.ok(!r.success && r.error.issues.some((i) => i.message === '请填写新价格'));
});
