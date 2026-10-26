// 校验文案单测（2026-10-26）：锁"用户可见的校验提示必须是中文"
//
// zod 的 issue.message 会原样进用户可见输出——服务端 ZodValidationPipe 拼进
// BizException.message/details，前端 defineApi 校验失败直接 toast。裸 min/max/enum
// 在挂着 zhCN 词条时也不会吐英文原文了，但词条是泛化文案（"数值过大：期望 string
// <=100 字符"），业务关键字段仍应写明确的 message。本文件锁这些显式文案。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { z } from 'zod';
import { CategorySortSchema } from './catalog/category.js';
import { PageQuerySchema } from './endpoint.js';
import { ProductImportSchema } from './product/import.js';
import { PurchaseLastPriceQuerySchema } from './purchase.js';
import { SaleLastPriceQuerySchema } from './sales.js';
import { UserCreateSchema } from './system.js';
import { ProductCreateSchema } from './product/product.js';

/** 取指定路径上第一条 issue 的 message；路径不存在直接失败，避免"改坏了但测试没红" */
function messageAt(result: z.ZodSafeParseResult<unknown>, path: (string | number)[]): string {
  assert.equal(result.success, false, '样例应当校验失败');
  const issue = result.error.issues.find(
    (i) => i.path.length === path.length && i.path.every((seg, idx) => seg === path[idx]),
  );
  assert.ok(issue, `未命中路径 ${path.join('.')}，实际：${JSON.stringify(result.error.issues.map((i) => i.path))}`);
  return issue.message;
}

/** 文案不含 zod 英文原文（Too big / Too small / expected ... / Invalid ...） */
function assertChinese(message: string): void {
  assert.equal(
    /Too (big|small)|expected \w+ to have|Invalid (input|option|enum)/i.test(message),
    false,
    `文案仍是 zod 英文原文：${message}`,
  );
}

test('分页：页码/每页条数/越界都给明确中文', () => {
  assert.equal(messageAt(PageQuerySchema.safeParse({ page: 0, pageSize: 10 }), ['page']), '页码最小为 1');
  assert.equal(messageAt(PageQuerySchema.safeParse({ page: 1, pageSize: 101 }), ['pageSize']), '每页最多 100 条');
  assert.equal(messageAt(PageQuerySchema.safeParse({ page: 1.5 }), ['page']), '页码须为整数');
  // coerce 层：非数字先变 NaN，撞的是"不是数字"而非 int/min，文案必须也写
  assert.equal(messageAt(PageQuerySchema.safeParse({ page: 'x' }), ['page']), '页码须为数字');
});

test('导入：空数据与行数上限都给明确中文', () => {
  assert.equal(messageAt(ProductImportSchema.safeParse({ rows: [] }), ['rows']), '没有可导入的数据');
  const tooMany = ProductImportSchema.safeParse({ rows: Array.from({ length: 1001 }, () => ({})) });
  assert.equal(messageAt(tooMany, ['rows']), '一次最多导入 1000 行，请拆分后分批导入');
});

test('商品别名：条目超长与逗号禁令都给明确中文', () => {
  const base = {
    code: 'A1',
    name: '商品',
    unitId: 1,
    salePrice: '1.00',
  };
  const longAlias = ProductCreateSchema.safeParse({ ...base, aliases: ['x'.repeat(51)] });
  assert.equal(messageAt(longAlias, ['aliases', 0]), '别名最长 50 个字符');
  const commaAlias = ProductCreateSchema.safeParse({ ...base, aliases: ['a,b'] });
  assert.equal(messageAt(commaAlias, ['aliases', 0]), '别名不能包含逗号');
});

test('最近成交价/进货价批量：空选择与 50 上限都给明确中文', () => {
  assert.equal(messageAt(SaleLastPriceQuerySchema.safeParse({ customerId: 1, productIds: [] }), ['productIds']), '请先选择商品');
  const saleTooMany = SaleLastPriceQuerySchema.safeParse({
    customerId: 1,
    productIds: Array.from({ length: 51 }, (_, i) => i + 1),
  });
  assert.equal(messageAt(saleTooMany, ['productIds']), '一次最多查询 50 个商品的最近成交价');
  assert.equal(messageAt(PurchaseLastPriceQuerySchema.safeParse({ productIds: [] }), ['productIds']), '请先选择商品');
});

test('分类排序：空 id 列表给明确中文', () => {
  assert.equal(messageAt(CategorySortSchema.safeParse({ parentId: null, ids: [] }), ['ids']), '排序列表不能为空');
});

test('用户名：过短与过长都给明确中文', () => {
  // 过短会先撞 min（"用户名至少 2 位"），这里只锁 max 那条
  const tooLong = UserCreateSchema.safeParse({
    username: 'x'.repeat(51),
    name: '张三',
    password: 'abc12345',
    roleId: 1,
  });
  assert.equal(messageAt(tooLong, ['username']), '用户名最长 50 位');
});

test('全部采样文案都不含 zod 英文原文', () => {
  const samples = [
    messageAt(PageQuerySchema.safeParse({ page: 0 }), ['page']),
    messageAt(PageQuerySchema.safeParse({ page: 1, pageSize: 101 }), ['pageSize']),
    messageAt(SaleLastPriceQuerySchema.safeParse({ customerId: 1, productIds: [] }), ['productIds']),
    messageAt(PurchaseLastPriceQuerySchema.safeParse({ productIds: [] }), ['productIds']),
    messageAt(CategorySortSchema.safeParse({ parentId: null, ids: [] }), ['ids']),
    messageAt(ProductImportSchema.safeParse({ rows: [] }), ['rows']),
  ];
  for (const message of samples) assertChinese(message);
});
