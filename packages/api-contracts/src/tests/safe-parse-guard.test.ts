// safeParse 永不抛异常护栏（2026-10-26，坑 104 的机制性锁）
//
// 背景：zod v4 的 refine **不短路**——同一个 schema 上的多个 refine，前一道失败后
// 后面几道仍会被调用（实测 z.string().refine(()=>false,'A').refine(()=>false,'B')
// 一次返回 ['A','B'] 两条 issue）。因此只要某个 refine 回调里调了会抛的函数
//（历史案例：dec() 对非法输入抛错），safeParse 就会把异常抛给调用方：
//   - 服务端 ZodValidationPipe 只 catch ZodError → 异常穿透成 500 SYSTEM_ERROR
//   - 前端 defineApi 的 parseBody 同样只处理 success===false 分支 → 白屏/未捕获
// 「用了 safeParse 就安全」是错的，真正的防线是回调内部自己兜 try/catch。
//
// 本测试的做法：把全仓 schema × 一组恶意输入全部喂进 safeParse，包一层 try/catch，
// 任何一条抛了就红。它不检查"文案对不对"（那是 schema-sweep 的职责），只锁
// "校验入口不许炸"。检测器本身先自检（THROWING_SCHEMA 必须被抓到），
// 否则一个永远不会红的护栏等于没有护栏。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import * as contracts from '../index.js';
import { collectAllSchemas } from './schema-collect.helper.js';

// 恶意输入池：目标是最大化"进到 refine 回调里"的概率——refine 只有在前面的类型/
// 长度规则全过之后才可能执行，所以池子里既要放类型错的（早失败），也要放
// 形状像真的（能走到业务回调）。NaN/Infinity/负零/-1e309 是金额与数值回调的经典爆点。
const HOSTILE_INPUTS: ReadonlyArray<readonly [string, unknown]> = [
  ['undefined', undefined],
  ['null', null],
  ['true', true],
  ['false', false],
  ['0', 0],
  ['-0', -0],
  ['-1', -1],
  ['1.5', 1.5],
  ['NaN', NaN],
  ['Infinity', Infinity],
  ['-Infinity', -Infinity],
  ['empty string', ''],
  ['"x"', 'x'],
  ['"-1"', '-1'],
  ['"1e309"', '1e309'],
  ['"0x10"', '0x10'],
  ['" 7 "', ' 7 '],
  ['全角数字', '５'],
  ['1000 个空格-x', ' '.repeat(1000) + 'x'],
  ['10 万个 x', 'x'.repeat(100_000)],
  ['NUL', '\u0000'],
  ['空对象', {}],
  ['{ a: 1 }', { a: 1 }],
  ['嵌套数组', [[1]]],
  ['空数组', []],
  ['[{}]', [{}]],
  ['[-1]', [-1]],
  ['[NaN]', [NaN]],
  ['分页负数', { page: -1, pageSize: -1 }],
  ['分页超大', { page: 1e9, pageSize: 1e9 }],
  ['type 陷阱', { toString: null }],
  ['bigint', 10n],
  ['Map', new Map()],
  ['Set', new Set()],
  ['空原型对象', Object.create(null)],
  ['__proto__ 注入', JSON.parse('{"__proto__":{"polluted":true}}')],
  ['日期串乱填', { dateFrom: '2026-02-31', dateTo: '2026-13-01' }],
];

// 跑一次 safeParse 并捕获异常；返回异常消息（无异常返回 null）
function thrownBy(schema: z.ZodType, input: unknown): string | null {
  try {
    schema.safeParse(input);
    return null;
  } catch (e) {
    return e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  }
}

test('检测器自检：refine 回调抛的异常必然被本护栏抓获', () => {
  // 这条同时是坑 104 的机制说明：zod 不短路，前一道 refine 失败后这道照样被调用
  const throwing = z
    .string()
    .refine(() => false, 'FIRST_FAILS')
    .refine(() => {
      throw new Error('REFINE_BLEW_UP');
    });
  const msg = thrownBy(throwing, 'x');
  assert.ok(msg, '检测器没抓到 refine 异常——护栏本身失效了');
  assert.match(msg, /REFINE_BLEW_UP/);
});

test('全仓 schema × 恶意输入：safeParse 一律不抛异常', () => {
  const schemas = collectAllSchemas(contracts);
  assert.ok(schemas.size >= 50, `只收集到 ${schemas.size} 个 schema，收集逻辑可能坏了`);

  const offenders: string[] = [];
  let parsed = 0;
  for (const [schema, path] of schemas) {
    for (const [label, input] of HOSTILE_INPUTS) {
      parsed += 1;
      const msg = thrownBy(schema, input);
      if (msg) offenders.push(`${path || '(匿名 schema)'} ← 输入 ${label}：${msg}`);
    }
  }

  assert.ok(parsed > 4500, `只跑了 ${parsed} 次 safeParse，输入池或收集逻辑可能失效`);
  assert.deepEqual(
    offenders,
    [],
    `以下 schema 的 safeParse 抛了异常（典型原因：refine 回调里调了会抛的函数，需在回调内 try/catch 兜 false）：\n${offenders.join('\n')}`,
  );
});
