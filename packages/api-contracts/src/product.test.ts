// 改价正数校验回归锁（2026-10-25 改 Number 浮点判定为 money-core Decimal）：
// 关键锁的不是"0 被拒"而是"垃圾输入不炸"——zod v4 链式 refine 前道失败不短路，
// dec() 对非金额文本抛 MoneyError，若裸用会把 VALIDATION_FAILED 炸成 500。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ProductCreateSchema,
  ProductUpdatePriceSchema,
  ProductUpdateSchema,
} from './product/product.js';
import { ProductImportRowSchema } from './product/import.js';

const parse = (input: unknown) => ProductUpdatePriceSchema.safeParse(input);

// 建档最小合法体（其余字段全走默认）
const baseSave = { code: 'E2E-TEST-1', unitId: 1, salePrice: '5' } as const;

test('商品名卫生：剥不可见字符与首尾空白后入库（nameField 接入，2026-10-25）', () => {
  const r = ProductCreateSchema.safeParse({ ...baseSave, name: ' \u200B可乐\u200B ' });
  assert.ok(r.success);
  assert.equal(r.data.name, '可乐');
});

test('商品名剥完为空 → 拒绝（请输入商品名称）', () => {
  const r = ProductCreateSchema.safeParse({ ...baseSave, name: '\u200B\u200B' });
  assert.ok(!r.success && r.error.issues.some((i) => i.message === '请输入商品名称'));
});

test('规格卫生（nullableTextField，2026-10-25）：剥除+trim 入库、空归一 null，三入口同源', () => {
  // 保存：脏规格净化，空白规格归 null（default(null) 兜缺省）
  const saved = ProductCreateSchema.parse({ ...baseSave, name: '测试品', spec: ' \u200B500g\u200B ' });
  assert.equal(saved.spec, '500g');
  assert.equal(ProductCreateSchema.parse({ ...baseSave, name: '测试品', spec: '   ' }).spec, null);
  assert.equal(ProductCreateSchema.parse({ ...baseSave, name: '测试品' }).spec, null);
  // 编辑差量：undefined = 不改动；脏值净化；显式 null = 清空
  const updBase = { id: 1, ...baseSave, name: '测试品' };
  assert.equal(ProductUpdateSchema.parse(updBase).spec, undefined);
  assert.equal(ProductUpdateSchema.parse({ ...updBase, spec: ' 777g ' }).spec, '777g');
  assert.equal(ProductUpdateSchema.parse({ ...updBase, spec: null }).spec, null);
  // 导入行：'' 口径（unitName/salePrice 为行必填项）
  assert.equal(
    ProductImportRowSchema.parse({ name: '测试品', unitName: '个', salePrice: '5', spec: ' \u200B500g ' }).spec,
    '500g',
  );
  assert.equal(
    ProductImportRowSchema.parse({ name: '测试品', unitName: '个', salePrice: '5', spec: '   ' }).spec,
    '',
  );
});

test('库存上下限：min>max 拒绝；值相等（含字形差异）与单边空通过（Decimal 比较）', () => {
  const bad = ProductCreateSchema.safeParse({ ...baseSave, name: '测试品', minStock: '5', maxStock: '3' });
  assert.ok(!bad.success && bad.error.issues.some((i) => i.message === '库存下限不能大于上限'));
  assert.equal(ProductCreateSchema.safeParse({ ...baseSave, name: '测试品', minStock: '3.00', maxStock: '3' }).success, true);
  assert.equal(ProductCreateSchema.safeParse({ ...baseSave, name: '测试品', minStock: '2' }).success, true);
});

test('编辑查重逃生口：confirmed 缺省 false、显式 true 可解析（2026-10-25 编辑防重）', () => {
  const base = { id: 1, ...baseSave, name: '测试品' };
  assert.equal(ProductUpdateSchema.parse(base).confirmed, false);
  assert.equal(ProductUpdateSchema.parse({ ...base, confirmed: true }).confirmed, true);
});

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
