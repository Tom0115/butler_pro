// 防回潮守护（随 pnpm test:packages）：
// 规则一：同一文件内引用同一组枚举值的 z.enum 至多一个实例（全域已收敛为文件内单实例）。
// 规则二（2026-10-25）：常量引用型实参（X_STATUS.Y 形态）标识一个具体域枚举，全包只许
// 一个实例——两个文件各建一份时，域常量增值/改值只会改到一处静默漏另一处（实例：product
// 与 inventory 曾各建 productStatusSchema）。裸字面量实参不查：不同域撞同值
// （purchase 与 sale-return 的 completed/cancelled）是巧合不是重复，并股反而错。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// 收集全部源文件的 z.enum 实参（剥空白），供两条规则共用。
// 扫描根是 src（本文件在 src/tests/，故取 '../'）——测试自 2026-10-27 起集中在 src/tests/，
// 若扫描根还写成 '.'，收集结果会退化成只剩 tests/ 下的非测试文件，两条规则在空集上
// 恒通过（护栏假绿，与坑 105 同形）。下面 SOURCE_FILES_MIN 是这条的防线。
const SOURCE_FILES_MIN = 20;
const TESTS_DIR = 'tests';

function enumArgOccurrences(): { rel: string; args: string[] }[] {
  const srcDir = fileURLToPath(new URL('../', import.meta.url));
  const walk = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) return e.name === TESTS_DIR ? [] : walk(p);
      return p.endsWith('.ts') && !p.endsWith('.test.ts') ? [p] : [];
    });
  return walk(srcDir).map((file) => ({
    rel: path.relative(srcDir, file).split(path.sep).join('/'),
    args: [...fs.readFileSync(file, 'utf8').matchAll(/z\.enum\(\[([^\]]+)\]\)/g)].map((m) =>
      m[1].replace(/\s+/g, ''),
    ),
  }));
}

test('扫描根正确：至少收集到 src 下全部源文件', () => {
  assert.ok(
    enumArgOccurrences().length >= SOURCE_FILES_MIN,
    `只收集到 ${enumArgOccurrences().length} 个源文件（期望 ≥ ${SOURCE_FILES_MIN}）——扫描根疑似指向了错误的目录`,
  );
});

test('同一文件内同一组 z.enum 实参不重复', () => {
  const dups: string[] = [];
  for (const { rel, args } of enumArgOccurrences()) {
    const counts = new Map<string, number>();
    for (const key of args) counts.set(key, (counts.get(key) ?? 0) + 1);
    for (const [key, n] of counts) if (n > 1) dups.push(`${rel} ×${n}: ${key}`);
  }
  assert.deepEqual(dups, [], '同文件出现重复 z.enum 实参——应收敛为文件内单实例引用');
});

test('常量引用型 z.enum 实参全包唯一实例', () => {
  const CONSTANT_ARG = /^[A-Z][A-Z0-9_]*\.[A-Z][A-Z0-9_]*$/;
  const owners = new Map<string, string>();
  const dups: string[] = [];
  for (const { rel, args } of enumArgOccurrences()) {
    for (const arg of args) {
      const tokens = arg.split(',').filter(Boolean);
      if (tokens.length === 0 || !tokens.every((t) => CONSTANT_ARG.test(t))) continue;
      const prev = owners.get(arg);
      if (prev && prev !== rel) dups.push(`${arg}: ${prev} 与 ${rel}`);
      else owners.set(arg, rel);
    }
  }
  assert.deepEqual(dups, [], '同一常量域的 z.enum 实参出现在多个文件——应收敛为单实例导出共用');
});
