// 校验失败汇总单测（2026-10-26 下沉单源后）：锁 message/details 拼装格式。
// 服务端 ZodValidationPipe 与前端 zod-error 都消费本实现，字段级消费方
// （开单格子标红等）依赖两端输出恒等——格式变更必须过这里。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { SalesReportQuerySchema } from '../report.js';
import { SalesListQuerySchema } from '../sales/sales.js';
import { VALIDATION_DETAILS_MAX, validationSummary } from '../core/validation.js';
// 副作用模块：词条配置跟 schema 语言走（生产经 barrel 加载）；node test 每文件
// 独立进程，本文件要断言中文 message 就必须显式加载
import '../core/zod-locale.js';

// 缺 N 个必填字段的 schema：parse({}) 一次产出 N 条同构 issue
function missingFieldsSchema(n: number) {
  const shape: Record<string, z.ZodType> = {};
  for (let i = 0; i < n; i++) shape[`f${i}`] = z.string();
  return z.object(shape);
}

test('validationSummary：字段路径点号拼接，空路径归 (root)', () => {
  const nested = validationSummary(
    z.object({ items: z.array(z.object({ qty: z.string() })) }).safeParse({ items: [{ qty: 1 }] }).error!,
  );
  assert.equal(nested.details[0].field, 'items.0.qty');
  assert.equal(nested.message, 'items.0.qty: 类型不正确，应为字符串，实际是数字');

  const root = validationSummary(z.string().safeParse(1).error!);
  assert.equal(root.details[0].field, '(root)');
});

test('validationSummary：不超过上限时全量列出，message 只有 head', () => {
  const s = validationSummary(missingFieldsSchema(5).safeParse({}).error!);
  assert.equal(s.details.length, 5);
  assert.equal(s.message, 'f0: 缺少必填字段；f1: 缺少必填字段；f2: 缺少必填字段；f3: 缺少必填字段；f4: 缺少必填字段');
});

test('validationSummary：超上限截断为 N 条 +「另有 N 处」尾注', () => {
  const over = VALIDATION_DETAILS_MAX + 7;
  const s = validationSummary(missingFieldsSchema(over).safeParse({}).error!);
  assert.equal(s.details.length, VALIDATION_DETAILS_MAX);
  assert.ok(s.message.endsWith(`；另有 7 处同类错误未列出`));
  // 头部仍只含前 N 条，首条错误不被埋
  assert.ok(s.message.startsWith(`f0: 缺少必填字段`));
});

test('validationSummary：空 issues 兜底「参数校验失败」', () => {
  const s = validationSummary({ issues: [] } as unknown as z.ZodError);
  assert.deepEqual(s.details, []);
  assert.equal(s.message, '参数校验失败');
});

test('refineDateWindow：反区间拒、错误挂 to 端、缺省与正区间放行', () => {
  const bad = SalesListQuerySchema.safeParse({ dateFrom: '2026-01-10', dateTo: '2026-01-01' });
  assert.equal(bad.success, false);
  const issue = (bad as { error: z.ZodError }).error.issues[0];
  assert.deepEqual(issue.path, ['dateTo']);
  assert.equal(issue.message, '开始日期不能晚于结束日期');

  assert.equal(
    SalesListQuerySchema.safeParse({ dateFrom: '2026-01-01', dateTo: '2026-01-10' }).success,
    true,
  );
  // 单端窗口（另一端缺省）无法比较，放行
  assert.equal(SalesListQuerySchema.safeParse({ dateFrom: '2026-01-10' }).success, true);
  assert.equal(SalesListQuerySchema.safeParse({}).success, true);
});

test('refineDateWindow：extend 保留基座 refine（report RangeQuery 的接入形态）', () => {
  const bad = SalesReportQuerySchema.safeParse({
    startDate: '2026-01-10',
    endDate: '2026-01-01',
    groupBy: 'day',
  });
  assert.equal(bad.success, false, 'RangeQuerySchema 上的 refine 必须被 .extend 继承，否则报表两端漏校验');
});
