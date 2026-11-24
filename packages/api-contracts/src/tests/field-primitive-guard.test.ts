// 字段原语护栏（2026-10-28）：全仓 id / version / count 一律走 core/number-field 原语，
// 禁止非 core 源文件再散写 z.number().int()——散写必然「一处有 positive/max、一处没有」
// （坑 94 同构：写两份必漂移）。仿 enum-dup.test.ts 的源码扫描写法，随 pnpm test:packages 跑。
//
// 扫描根是 src（本文件在 src/tests/，故取 '../'）；SKIP core 是因为原语自身在 core 里实现。
// 若扫描根写错会退化成空集恒通过——SOURCE_FILES_MIN 是这条假绿的防线（同坑 105）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SOURCE_FILES_MIN = 20;
const SKIP_DIRS = new Set(['tests', 'core']);

function sourceFiles(): string[] {
  const srcDir = fileURLToPath(new URL('../', import.meta.url));
  const walk = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) return SKIP_DIRS.has(e.name) ? [] : walk(p);
      return p.endsWith('.ts') && !p.endsWith('.test.ts') ? [p] : [];
    });
  return walk(srcDir);
}

interface Hit {
  rel: string;
  line: number;
  text: string;
}

function occurrences(re: RegExp): Hit[] {
  const srcDir = fileURLToPath(new URL('../', import.meta.url));
  const out: Hit[] = [];
  for (const file of sourceFiles()) {
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (re.test(line)) {
        out.push({
          rel: path.relative(srcDir, file).split(path.sep).join('/'),
          line: i + 1,
          text: line.trim().slice(0, 120),
        });
      }
    });
  }
  return out;
}

const fmt = (hits: Hit[]): string => hits.map((h) => `${h.rel}:${h.line}: ${h.text}`).join('\n');

test('扫描根正确：至少收集到 src 下全部源文件', () => {
  assert.ok(
    sourceFiles().length >= SOURCE_FILES_MIN,
    `只收集到 ${sourceFiles().length} 个源文件（期望 ≥ ${SOURCE_FILES_MIN}）——扫描根疑似指错`,
  );
});

test('禁止非 core 散写 z.number().int()（id/version/count 走原语）', () => {
  const hits = occurrences(/z\.number\(\)\.int\(\)/);
  assert.deepEqual(
    hits,
    [],
    `以下位置散写 z.number().int()，请改用 idField / versionField / countField：\n${fmt(hits)}`,
  );
});

test('禁止非 core 散写 z.array(z.number().int())（改用 idListField）', () => {
  const hits = occurrences(/z\.array\(z\.number\(\)\.int\(\)\)/);
  assert.deepEqual(
    hits,
    [],
    `以下位置散写 id 数组，请改用 idListField：\n${fmt(hits)}`,
  );
});

test('禁止非 core 手拼 z.array(idField())（同样改用 idListField）', () => {
  // 2026-11-04 商品域审查 F2：上一条只认 z.array(z.number().int()) 的字面形态，
  // 而 hand-rolled `z.array(idField()).max(max)` 一样能过 lint/typecheck、id 原语也用了，
  // 唯一丢掉的是 idListField 末尾的**集合语义**（按集合去重）——批量入参重复 id 会让
  // skipped 与审计把同一行说两遍。品牌/单位早就是 idListField，商品批量删除漏了。
  const hits = occurrences(/z\.array\(\s*idField\(\s*\)\s*\)/);
  assert.deepEqual(
    hits,
    [],
    `以下位置手拼 id 数组，请改用 idListField（自带集合去重与统一上限）：\n${fmt(hits)}`,
  );
});

test('禁止非 core 的主键出参用裸 z.number()（DTO id 也要走 idField）', () => {
  // 只认主键键名（id / xxxId），不误伤 refId（多态引用、期初可能为 0）等非主键数字
  const hits = occurrences(
    /\b(?:id|productId|unitId|customerId|categoryId|brandId)\s*:\s*z\.number\(\)/,
  );
  assert.deepEqual(
    hits,
    [],
    `以下位置的主键用裸 z.number()，请改用 idField（id 在 wire 上必须是十进制字符串）：\n${fmt(hits)}`,
  );
});
