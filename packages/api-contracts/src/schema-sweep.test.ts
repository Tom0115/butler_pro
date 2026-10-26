// 全仓 schema 文案扫描（2026-10-26）：从 barrel 收集所有 ZodType，喂一组通用坏输入，
// 断言任何 issue.message 都不含 zod 英文原文——裸规则靠 zod-locale 的自研词条兜底，
// 显式 message 天然优先。这是防漏网的结构性 dragnet：任何新 schema 在任何规则上
// 吐出英文/机翻残留，本测试直接红，不依赖作者记得写文案。
//
// 边界：只扫"消息语言"，不判措辞优劣（那是 zod-locale.test.ts 矩阵的职责）；
// transform 抛异常（pitfall 104 的 refine 回调边界）不属于本测试职责，静默跳过。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { z } from 'zod';
import * as contracts from './index.js';

// zod 英文原文特征（官方 en 词条的全部句式特征词；中文文案不含这些 ASCII 词）
const ENGLISH_RE = /Too big|Too small|Invalid |Unrecognized|expected|received|must be|characters|elements|multiple of|one of/i;

function isSchema(v: unknown): v is z.ZodType {
  return (
    typeof v === 'object' &&
    v !== null &&
    typeof (v as { safeParse?: unknown }).safeParse === 'function' &&
    typeof (v as { parse?: unknown }).parse === 'function'
  );
}

// 深度优先收集 barrel 里的全部 schema（含分组对象里的嵌套项，如 authContracts.login.bodySchema）
function collectSchemas(root: unknown, out: Map<z.ZodType, string>, path: string, depth: number): void {
  if (root == null || depth > 3) return;
  if (isSchema(root)) {
    if (!out.has(root)) out.set(root, path);
    return;
  }
  if (Array.isArray(root)) {
    root.forEach((v, i) => collectSchemas(v, out, `${path}[${i}]`, depth + 1));
    return;
  }
  if (typeof root === 'object') {
    for (const [k, v] of Object.entries(root)) {
      collectSchemas(v, out, path ? `${path}.${k}` : k, depth + 1);
    }
  }
}

// 通用坏输入池：覆盖 invalid_type（undefined/null/布尔/对象/数组/NaN）、
// too_big（超长串）、invalid_value（撞枚举）、coerce（'x' → NaN）等高频分支。
// 不是每条输入对每个 schema 都失败——解析成功的样例不产出 issue，自然跳过。
const BAD_INPUTS: ReadonlyArray<readonly [string, unknown]> = [
  ['undefined', undefined],
  ['null', null],
  ['true', true],
  ['0', 0],
  ['-1', -1],
  ['1.5', 1.5],
  ['NaN', NaN],
  ['empty-string', ''],
  ['"x"', 'x'],
  ['501-char string', 'x'.repeat(501)],
  ['empty object', {}],
  ['empty array', []],
  ['number array', [0]],
  ['NaN array', [NaN]],
  ["{ page: 'x' }", { page: 'x' }],
  ['zero-width string', '​'],
];

function describeSchema(s: z.ZodType, names: Map<z.ZodType, string>): string {
  return names.get(s) ?? '(匿名 schema)';
}

test('barrel 收集到的 schema 数量达到规模下限（防收集逻辑静默失效）', () => {
  const schemas = new Map<z.ZodType, string>();
  collectSchemas(contracts, schemas, '', 0);
  assert.ok(schemas.size >= 50, `barrel 只收集到 ${schemas.size} 个 schema，收集逻辑可能坏了`);
});

test('全量 schema × 坏输入：issue.message 一律中文（无 zod 英文原文）', () => {
  const schemas = new Map<z.ZodType, string>();
  collectSchemas(contracts, schemas, '', 0);
  const offenders: string[] = [];
  let checked = 0;
  for (const schema of schemas.keys()) {
    for (const [label, input] of BAD_INPUTS) {
      let result: z.ZodSafeParseResult<unknown>;
      try {
        result = schema.safeParse(input);
      } catch {
        continue; // transform 抛异常是 pitfall 104 的管辖域，这里不判
      }
      if (result.success) continue;
      checked += 1;
      for (const issue of result.error.issues) {
        if (ENGLISH_RE.test(issue.message)) {
          offenders.push(
            `${describeSchema(schema, schemas)} ← 输入 ${label}：${issue.message}` +
              (issue.path.length ? `（path: ${issue.path.join('.')}）` : ''),
          );
        }
      }
    }
  }
  assert.ok(checked > 500, `实际只触发了 ${checked} 次校验失败，坏输入池可能失效`);
  assert.deepEqual(offenders, [], `以下 schema 吐出了英文原文：\n${offenders.join('\n')}`);
});
