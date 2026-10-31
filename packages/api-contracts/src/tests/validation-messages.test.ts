// 校验文案单测（2026-10-26）：锁"用户可见的校验提示必须是中文"
//
// zod 的 issue.message 会原样进用户可见输出——服务端 ZodValidationPipe 拼进
// BizException.message/details，前端 defineApi 校验失败直接 toast。裸 min/max/enum
// 在挂着 zhCN 词条时也不会吐英文原文了，但词条是泛化文案（"数值过大：期望 string
// <=100 字符"），业务关键字段仍应写明确的 message。本文件锁这些显式文案。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { z } from 'zod';
import {
  CategoryIdSchema,
  CategorySaveSchema,
  CategorySortSchema,
  CategoryUpdateSchema,
  CATEGORY_SORT_IDS_MAX,
  CATEGORY_SORT_ORDER_MAX,
} from '../master-data/category.js';
import { ORDER_ITEMS_MAX, STOCKTAKE_SAVE_MAX } from '../core/constants.js';
import { PageQuerySchema } from '../core/endpoint.js';
import { StocktakeSaveActualSchema } from '../inventory/stocktake.js';
import { ProductImportSchema } from '../product/import.js';
import {
  PurchaseCreateSchema,
  PurchaseLastPriceQuerySchema,
  PurchaseUpdateSchema,
} from '../purchase.js';
import {
  SaleHoldSaveSchema,
  SaleLastPriceQuerySchema,
  SalesCreateSchema,
  SalesUpdateSchema,
} from '../sales/sales.js';
import { SaleReturnCreateSchema, SaleReturnUpdateSchema } from '../sales/sale-return.js';
import { UserCreateSchema } from '../system.js';
import { ProductCreateSchema } from '../product/product.js';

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
  // 2026-10-26 补的容量上限：无上限等于允许单请求塞任意长 id 列表
  const tooMany = CategorySortSchema.safeParse({
    parentId: null,
    ids: Array.from({ length: CATEGORY_SORT_IDS_MAX + 1 }, (_, i) => i + 1),
  });
  assert.equal(messageAt(tooMany, ['ids']), `一次最多排序 ${CATEGORY_SORT_IDS_MAX} 个分类，超过请改用编辑逐个调整`);
  // 2026-10-30 补的去重：重复 id 会把同一行写两次、并让服务端"数量齐全"校验失效
  const duplicated = CategorySortSchema.safeParse({ parentId: null, ids: [3, 1, 3] });
  assert.equal(messageAt(duplicated, ['ids']), '排序列表存在重复分类');
});

test('分类排序值：上界收到 100 万（int4 顶部会让下一条新建溢出）', () => {
  assert.equal(CATEGORY_SORT_ORDER_MAX, 1_000_000);
  assert.equal(
    CategorySaveSchema.safeParse({ name: '类', parentId: null, sortOrder: 1_000_000 }).success,
    true,
  );
  const overflow = CategorySaveSchema.safeParse({ name: '类', parentId: null, sortOrder: 1_000_001 });
  assert.equal(messageAt(overflow, ['sortOrder']), '排序超出范围（最大 1000000）');
});

test('删除入参的 version 必填：不带版本 = 关掉乐观锁，必须被拦（2026-11-01）', () => {
  // 此前 optional："不带版本"静默退化为无条件删除，而唯一的调用方（UI 删除按钮）本来就带
  assert.equal(CategoryIdSchema.safeParse({ id: 1 }).success, false);
  assert.equal(CategoryIdSchema.safeParse({ id: 1, version: 0 }).success, true);
});

test('编辑入参不收 sortOrder：旧调用方带该键不报错、但拿不到（2026-11-01）', () => {
  // 位置只归排序端点（CategoryUpdateSchema.omit）：旧客户端继续携带不会 4xx，
  // 但服务端拿不到它——"改了位置"的意图只能走 categorySort
  const parsed = CategoryUpdateSchema.safeParse({
    id: 1,
    name: '类',
    parentId: null,
    version: 0,
    sortOrder: 3,
  });
  assert.equal(parsed.success, true);
  assert.equal(Object.hasOwn(parsed.data ?? {}, 'sortOrder'), false);
  // 新建仍可指定初始位置（行尚不存在，没有"旧快照写回"的问题）
  assert.equal(
    CategorySaveSchema.safeParse({ name: '类', parentId: null, sortOrder: 3 }).success,
    true,
  );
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

test('单据明细行数上限：销售/挂单/退货/进货七处同口径', () => {
  // 2026-10-26：明细数组此前只有 .min(1)——2MB body 等于允许单请求塞几千行，
  // 服务端逐行 insert + 逐商品取行锁会撞超时整单回滚，用户只看到"系统繁忙"。
  const tooMany = Array.from({ length: ORDER_ITEMS_MAX + 1 }, () => ({
    productId: 1,
    qty: '1',
    unitPrice: '1.00',
  }));
  const cases: Array<[string, z.ZodType, Record<string, unknown>]> = [
    ['销售单', SalesCreateSchema, { saleDate: '2026-10-01' }],
    ['销售单编辑', SalesUpdateSchema, { id: 1, saleDate: '2026-10-01', expectedVersion: 0 }],
    ['挂单', SaleHoldSaveSchema, { name: '挂单A', saleDate: '2026-10-01' }],
    ['退货单', SaleReturnCreateSchema, { returnDate: '2026-10-01' }],
    ['退货单编辑', SaleReturnUpdateSchema, { id: 1, returnDate: '2026-10-01', expectedVersion: 0 }],
    ['进货单', PurchaseCreateSchema, { purchaseDate: '2026-10-01' }],
    ['进货单编辑', PurchaseUpdateSchema, { id: 1, purchaseDate: '2026-10-01', expectedVersion: 0 }],
  ];
  for (const [label, schema, base] of cases) {
    const result = schema.safeParse({ ...base, items: tooMany });
    // 只锁 items 的 too_big——其余字段由 base 补齐，避免撞到别的规则掩盖真问题
    const issue = result.success
      ? undefined
      : result.error.issues.find((i) => i.path[0] === 'items' && i.code === 'too_big');
    assert.ok(issue, `${label} 未拦住 ${ORDER_ITEMS_MAX + 1} 行明细`);
    assert.equal(issue.message, `一单最多 ${ORDER_ITEMS_MAX} 行明细，请拆分成多单`);
    assertChinese(issue.message);
  }
});

test('盘点录入实盘：单次提交行数上限（增量语义，不等同单据行数）', () => {
  const tooMany = Array.from({ length: STOCKTAKE_SAVE_MAX + 1 }, (_, i) => ({
    itemId: i + 1,
    actualQty: '1',
  }));
  assert.equal(
    messageAt(StocktakeSaveActualSchema.safeParse({ id: 1, items: tooMany }), ['items']),
    `一次最多保存 ${STOCKTAKE_SAVE_MAX} 行实盘，请分批保存`,
  );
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
