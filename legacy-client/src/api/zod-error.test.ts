import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import { ERR } from '@butler/api-contracts';
import { validationFailure } from './zod-error.js';

// 前端先行校验失败必须变成"用户能看懂 + 程序能分支"的结构（2026-10-26）。
// 此前抛裸 ZodError：不经过 axios 拦截器、全仓无捕获，最终只剩一句通用异常提示。

test('validationFailure: 与服务端 VALIDATION_FAILED 同形（code/message/details）', () => {
  const schema = z.object({ name: z.string().min(1, '请输入品牌名称') });
  const result = schema.safeParse({ name: '' });
  assert.equal(result.success, false);
  const failure = validationFailure(result.error);
  assert.equal(failure.code, ERR.VALIDATION.FAILED);
  assert.equal(failure.message, 'name: 请输入品牌名称');
  assert.deepEqual(failure.details, [{ field: 'name', message: '请输入品牌名称' }]);
});

test('validationFailure: 数组下标进 field 路径（开单格子标红按 items.N.xxx 解析）', () => {
  const schema = z.object({ items: z.array(z.object({ qty: z.string().min(1, '请填数量') })) });
  const result = schema.safeParse({ items: [{ qty: '1' }, { qty: '' }] });
  assert.equal(result.success, false);
  const failure = validationFailure(result.error);
  assert.equal(failure.details[0].field, 'items.1.qty');
});

test('validationFailure: 根级错误 field 记为 (root)（与服务端管道同款拼法）', () => {
  const result = z.string().min(1, '不能为空').safeParse('');
  assert.equal(result.success, false);
  const failure = validationFailure(result.error);
  assert.equal(failure.details[0].field, '(root)');
  assert.equal(failure.message, '(root): 不能为空');
});

test('validationFailure: 超 20 条折叠成计数，不把首条埋在噪音里', () => {
  const schema = z.array(z.string().min(1, '不能为空')).length(30);
  const result = schema.safeParse(Array.from({ length: 30 }, () => ''));
  assert.equal(result.success, false);
  const failure = validationFailure(result.error);
  assert.equal(failure.details.length, 20);
  assert.ok(failure.message.endsWith('；另有 10 处同类错误未列出'), failure.message);
});

test('validationFailure: 文案不含 zod 英文原文（挂 zhCN 词条后仍兜底）', () => {
  const result = z.string().max(100).safeParse('x'.repeat(101));
  assert.equal(result.success, false);
  const failure = validationFailure(result.error);
  assert.equal(/Too big|expected string/i.test(failure.message), false, failure.message);
});
