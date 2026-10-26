// zod 全局中文文案单测（2026-10-26）：锁"裸 min/max/enum 不再吐英文原文"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
// 副作用模块：import 即 z.config(z.locales.zhCN())
import { ZOD_LOCALE } from './zod-locale.js';

test('zod-locale：加载即把全局词条切到 zh-CN', () => {
  assert.equal(ZOD_LOCALE, 'zh-CN');
});

test('zod-locale：裸 max 文案为中文（不再出现 zod 英文原文）', () => {
  const bad = z.string().max(100).safeParse('x'.repeat(101));
  assert.ok(bad.success === false);
  const message = bad.error.issues[0].message;
  assert.equal(
    /Too big|expected string/i.test(message),
    false,
    `仍为英文原文：${message}`,
  );
  assert.ok(message.includes('100'), `文案应含上限数字：${message}`);
});

test('zod-locale：裸 array.min 文案为中文', () => {
  const bad = z.array(z.number()).min(1).safeParse([]);
  assert.ok(bad.success === false);
  const message = bad.error.issues[0].message;
  assert.equal(
    /Too small|expected array/i.test(message),
    false,
    `仍为英文原文：${message}`,
  );
});

test('zod-locale：显式 message 优先于全局词条（不被覆盖）', () => {
  const bad = z.string().max(50, '品牌名称最长 50 个字符').safeParse('x'.repeat(51));
  assert.ok(bad.success === false);
  assert.equal(bad.error.issues[0].message, '品牌名称最长 50 个字符');
});
