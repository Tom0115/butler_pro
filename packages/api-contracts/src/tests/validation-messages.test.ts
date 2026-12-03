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
  CategoryUpdateSchema,
} from '../dictionaries/category.js';
import { ORDER_ITEMS_MAX, SALE_ITEM_KIND, SaleItemDtoSchema } from '../sales/sales-common.js';
import { PAGE_MAX, PageQuerySchema } from '../core/pagination.js';
import {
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
  assert.equal(
    messageAt(PageQuerySchema.safeParse({ page: PAGE_MAX + 1 }), ['page']),
    `页码最大为 ${PAGE_MAX}`,
  );
});

test('商品别名：条目超长与逗号禁令都给明确中文', () => {
  const base = {
    code: 'A1',
    name: '商品',
    unitId: '1',
    salePrice: '1.00',
  };
  const longAlias = ProductCreateSchema.safeParse({ ...base, aliases: ['x'.repeat(51)] });
  assert.equal(messageAt(longAlias, ['aliases', 0]), '别名最长 50 个字符');
  const commaAlias = ProductCreateSchema.safeParse({ ...base, aliases: ['a,b'] });
  assert.equal(messageAt(commaAlias, ['aliases', 0]), '别名不能包含逗号');
});

test('最近成交价批量：空选择与上限都给明确中文', () => {
  assert.equal(messageAt(SaleLastPriceQuerySchema.safeParse({ customerId: '1', productIds: [] }), ['productIds']), '请先选择商品');
  const saleTooMany = SaleLastPriceQuerySchema.safeParse({
    customerId: '1',
    productIds: Array.from({ length: ORDER_ITEMS_MAX + 1 }, (_, i) => String(i + 1)),
  });
  assert.equal(messageAt(saleTooMany, ['productIds']), `一次最多查询 ${ORDER_ITEMS_MAX} 个商品的最近成交价`);
});



test('删除入参的 version 必填：不带版本 = 关掉乐观锁，必须被拦（2026-11-01）', () => {
  // 此前 optional："不带版本"静默退化为无条件删除，而唯一的调用方（UI 删除按钮）本来就带
  assert.equal(CategoryIdSchema.safeParse({ id: '1' }).success, false);
  assert.equal(CategoryIdSchema.safeParse({ id: '1', version: 0 }).success, true);
});

test('编辑/新建入参都不收 sortOrder：带该键被拒收（strict；位置由服务端 append 维护）', () => {
  // 位置只归服务端（建档/移动时 append=max+1，无独立排序端点）：任何入口带 sortOrder
  // 都说明调用方用了不存在的契约，作为未知字段直接报错，而不是静默丢弃
  const parsed = CategoryUpdateSchema.safeParse({
    id: '1',
    name: '类',
    parentId: null,
    version: 0,
    sortOrder: 3,
  });
  assert.ok(!parsed.success);
  assert.ok(parsed.error.issues.some((i) => i.code === 'unrecognized_keys' && i.keys.includes('sortOrder')));

  const save = CategorySaveSchema.safeParse({ name: '类', parentId: null, sortOrder: 3 });
  assert.ok(!save.success);
  assert.ok(save.error.issues.some((i) => i.code === 'unrecognized_keys' && i.keys.includes('sortOrder')));
});

test('用户名：过短与过长都给明确中文', () => {
  // 过短会先撞 min（"用户名至少 2 位"），这里只锁 max 那条
  const tooLong = UserCreateSchema.safeParse({
    username: 'x'.repeat(51),
    name: '张三',
    password: 'abc12345',
  });
  assert.equal(messageAt(tooLong, ['username']), '用户名最长 50 位');
});

test('单据明细行数上限：销售/退货/进货六处同口径', () => {
  // 2026-10-26：明细数组此前只有 .min(1)——2MB body 等于允许单请求塞几千行，
  // 服务端逐行 insert + 逐商品取行锁会撞超时整单回滚，用户只看到"系统繁忙"。
  const tooMany = Array.from({ length: ORDER_ITEMS_MAX + 1 }, () => ({
    productId: '1',
    qty: '1',
    unitPrice: '1.00',
  }));
  const cases: Array<[string, z.ZodType, Record<string, unknown>]> = [
    ['销售单', SalesCreateSchema, { saleDate: '2026-10-01' }],
    ['销售单编辑', SalesUpdateSchema, { id: '1', saleDate: '2026-10-01', expectedVersion: 0 }],
    ['退货单', SaleReturnCreateSchema, { returnDate: '2026-10-01' }],
    ['退货单编辑', SaleReturnUpdateSchema, { id: '1', returnDate: '2026-10-01', expectedVersion: 0 }],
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

test('销售明细 qty：数量域收口（正数、两位小数文本）', () => {
  const item = (qty: string) => ({
    kind: SALE_ITEM_KIND.STANDARD,
    productId: '1',
    qty,
    preDiscountUnitPrice: '1.00',
    finalUnitPrice: '1.00',
  });
  const base = { saleDate: '2026-10-01' };
  assert.equal(
    messageAt(SalesCreateSchema.safeParse({ ...base, items: [item('0.00')] }), ['items', 0, 'qty']),
    '数量须大于 0',
  );
  assert.equal(
    messageAt(SalesCreateSchema.safeParse({ ...base, items: [item('-1.00')] }), ['items', 0, 'qty']),
    '数量须大于 0',
  );
  assert.equal(SalesCreateSchema.safeParse({ ...base, items: [item('1.5')] }).success, true);

  assert.equal(
    messageAt(
      SalesCreateSchema.safeParse({
        ...base,
        items: [{ kind: SALE_ITEM_KIND.CUSTOM, name: '   ', unit: '个', qty: '1', preDiscountUnitPrice: '1', finalUnitPrice: '1' }],
      }),
      ['items', 0, 'name'],
    ),
    '自定义商品需填写名称',
  );
  assert.equal(
    messageAt(
      SalesCreateSchema.safeParse({
        ...base,
        items: [{ kind: SALE_ITEM_KIND.CUSTOM, name: '临时件', unit: '  ', qty: '1', preDiscountUnitPrice: '1', finalUnitPrice: '1' }],
      }),
      ['items', 0, 'unit'],
    ),
    '自定义商品需填写单位',
  );
  const badKind = SalesCreateSchema.safeParse({
    ...base,
    items: [{ kind: 'other', qty: '1', preDiscountUnitPrice: '1', finalUnitPrice: '1' }],
  });
  assert.equal(badKind.success, false);
  for (const issue of badKind.error.issues) assertChinese(issue.message);

  const dtoRow = {
    id: '1',
    productId: '1',
    productName: '商品',
    productCode: null,
    brand: null,
    spec: null,
    unitName: '个',
    qty: '1.50',
    preDiscountUnitPrice: '1.00',
    finalUnitPrice: '1.00',
    discountRate: '100.00',
    lineAmount: '1.50',
    taxRate: '0.00',
    taxAmount: '0.00',
    remark: null,
    searchMatched: false,
  };
  assert.equal(SaleItemDtoSchema.safeParse(dtoRow).success, true);
  assert.equal(
    messageAt(SaleItemDtoSchema.safeParse({ ...dtoRow, qty: '1.5' }), ['qty']),
    '数量文本必须是规范的两位小数',
  );
});

test('全部采样文案都不含 zod 英文原文', () => {
  const samples = [
    messageAt(PageQuerySchema.safeParse({ page: 0 }), ['page']),
    messageAt(PageQuerySchema.safeParse({ page: 1, pageSize: 101 }), ['pageSize']),
    messageAt(SaleLastPriceQuerySchema.safeParse({ customerId: '1', productIds: [] }), ['productIds']),
  ];
  for (const message of samples) assertChinese(message);
});
