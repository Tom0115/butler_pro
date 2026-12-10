// zod 全局中文词条单测（2026-10-26 自研词条后扩为矩阵锁）：锁"任何裸规则都输出自然中文"
//
// 覆写表 zod-locale.ts 的每个分支都用真实 zod 构造触发（不手造 issue 对象），
// 断言三件事：中文、不含 zod 英文/机翻残留、措辞是设计目标文案。
// 将来升级 zod 新增 issue code 时，本文件若没锁到的新分支会静默走官方 zhCN 兜底
// （仍是中文）；若官方词条再改坏，全仓扫描 schema-sweep.test.ts 会红。
// 2026-12-10 收口重写补一钉：invalid_value 空 values 不产出悬空冒号
// （z.enum([]) 构造不抛，真库探针实证可达；z.promise 恒校验内层，expected='promise'
// 在 zod 4.5.4 不会产出，词条表不收投机键）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
// 副作用模块：import 即 z.config(自研中文词条)
import { ZOD_LOCALE } from '../core/zod-locale.js';

// 英文原文/机翻残留特征（官方 en 词条与官方 zhCN 机翻的混合特征词）
const ENGLISH_RE = /Too (big|small)|expected|received|Invalid (input|option|value|type|element|key|format|string|number)|Unrecognized|数值过大|数值过小|无效输入：期望|instanceof/i;

function firstMessage(result: z.ZodSafeParseResult<unknown>): string {
  assert.equal(result.success, false, '样例应当校验失败');
  const message = result.error.issues[0].message;
  assert.doesNotMatch(message, ENGLISH_RE, `疑似英文原文或机翻残留：${message}`);
  return message;
}

test('zod-locale：加载即把全局词条切到 zh-CN', () => {
  assert.equal(ZOD_LOCALE, 'zh-CN');
});

test('invalid_type 矩阵：缺字段/null/类型错三种高频场景', () => {
  const s = z.object({ name: z.string() });
  assert.equal(firstMessage(s.safeParse({})), '缺少必填字段');
  assert.equal(firstMessage(s.safeParse({ name: null })), '该字段不能为空');
  assert.equal(firstMessage(s.safeParse({ name: 123 })), '类型不正确，应为字符串，实际是数字');
  assert.equal(firstMessage(s.safeParse({ name: [1] })), '类型不正确，应为字符串，实际是数组');
  assert.equal(firstMessage(s.safeParse({ name: {} })), '类型不正确，应为字符串，实际是对象');
  assert.equal(firstMessage(z.object({ f: z.boolean() }).safeParse({ f: 'yes' })), '类型不正确，应为布尔值，实际是字符串');
});

test('int/coerce：整数与数字类型期待', () => {
  assert.equal(firstMessage(z.number().int().safeParse(1.5)), '类型不正确，应为整数，实际是数字');
  // coerce 层：'x' 先被 coerce 成 NaN，撞的是"应为数字"类型层
  assert.equal(firstMessage(z.coerce.number().safeParse('x')), '类型不正确，应为数字，实际是NaN');
});

test('too_big/too_small 矩阵：string/array/number/file/bigint/set', () => {
  assert.equal(firstMessage(z.string().max(5).safeParse('abcdef')), '最多 5 个字符');
  assert.equal(firstMessage(z.string().min(5).safeParse('ab')), '最少 5 个字符');
  // z.length 的精确边界走 exact 分支
  assert.equal(firstMessage(z.string().length(5).safeParse('ab')), '长度必须为 5 个字符');
  assert.equal(firstMessage(z.array(z.string()).max(2).safeParse(['a', 'b', 'c'])), '最多 2 项');
  assert.equal(firstMessage(z.array(z.string()).min(2).safeParse(['a'])), '最少 2 项');
  assert.equal(firstMessage(z.set(z.string()).min(2).safeParse(new Set(['a']))), '最少 2 项');
  assert.equal(firstMessage(z.number().max(10).safeParse(11)), '不能大于 10');
  assert.equal(firstMessage(z.number().min(1).safeParse(0)), '不能小于 1');
  // 排他边界（positive：min 0 排他）
  assert.equal(firstMessage(z.number().positive().safeParse(0)), '必须大于 0');
  assert.equal(firstMessage(z.bigint().min(10n).safeParse(3n)), '不能小于 10');
  // date origin 的边界值以北京时间分钟精度展示（UTC 输入 00:00 → +08 墙钟 08:00，坑 72 同口径）
  assert.match(
    firstMessage(z.date().max(new Date('2020-01-01T00:00:00Z')).safeParse(new Date('2021-06-01T00:00:00Z'))),
    /^不能晚于 2020-01-01 08:00$/,
  );
});

test('invalid_value：枚举与 literal 的中文列举', () => {
  assert.equal(firstMessage(z.enum(['a', 'b']).safeParse('c')), '仅允许以下之一："a"、"b"');
  assert.equal(firstMessage(z.literal('only').safeParse('other')), '仅允许 "only"');
});

test('invalid_value 空 values：不产出悬空冒号，回退官方兜底', () => {
  // z.enum([]) 在 zod 4 构造不抛、产 invalid_value + 空 values（真库探针实证），类型面需双断言构造
  const emptyEnum = (z.enum as unknown as (values: readonly string[]) => z.ZodType)([]);
  const message = firstMessage(emptyEnum.safeParse('x'));
  assert.ok(!message.endsWith('：'), `空 values 产出悬空冒号：${message}`);
  assert.match(message, /^无效选项/);
});

test('invalid_format：正则不吐 pattern、前缀后缀与字典分支', () => {
  assert.equal(firstMessage(z.string().regex(/^\d+$/).safeParse('abc')), '格式不正确');
  assert.equal(firstMessage(z.string().startsWith('AB').safeParse('zz')), '必须以 "AB" 开头');
  assert.equal(firstMessage(z.string().endsWith('X').safeParse('zz')), '必须以 "X" 结尾');
  assert.equal(firstMessage(z.email().safeParse('nope')), '邮箱格式不正确');
});

test('not_multiple_of / unrecognized_keys / invalid_union', () => {
  assert.equal(firstMessage(z.number().multipleOf(2).safeParse(3)), '必须是 2 的倍数');
  assert.equal(
    firstMessage(z.strictObject({ a: z.string() }).safeParse({ a: 'x', b: 1, c: 2 })),
    '出现未知字段：b、c',
  );
  assert.equal(firstMessage(z.union([z.string(), z.number()]).safeParse(true)), '输入格式不正确');
});

test('显式 message 优先于全局词条（不被覆盖）', () => {
  const bad = z.string().max(50, '品牌名称最长 50 个字符').safeParse('x'.repeat(51));
  assert.ok(bad.success === false);
  assert.equal(bad.error.issues[0].message, '品牌名称最长 50 个字符');
});
