import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { INVENTORY_BIZ_TYPES } from '@butler/api-contracts';










function findRepoRoot(start: string): string {
  let dir = start;
  for (let i = 0; i < 6; i += 1) {
    if (existsSync(join(dir, 'server', 'src')) && existsSync(join(dir, 'packages', 'api-contracts', 'src'))) {
      return dir;
    }
    dir = resolve(dir, '..');
  }
  throw new Error(`未找到仓库根（起点 ${start}）`);
}

const repoRoot = findRepoRoot(process.cwd());
const SRC_ROOTS = [join(repoRoot, 'server/src'), join(repoRoot, 'packages/api-contracts/src')];
const ALLOW_FILES = new Set([join(repoRoot, 'packages/api-contracts/src/inventory/biz-types.ts')]);

const VALUES = Object.values(INVENTORY_BIZ_TYPES);
const LITERAL = new RegExp(`['"](${VALUES.join('|')})['"]`);

function walk(dir: string, out: string[]): void {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'generated') continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else if (name.endsWith('.ts') && !name.endsWith('.test.ts')) out.push(full);
  }
}


function stripComments(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

test('biz-type 字面量只允许出现在 biz-types.ts（禁止第二份副本）', () => {
  const files: string[] = [];
  for (const root of SRC_ROOTS) walk(root, files);

  const violations: string[] = [];
  for (const file of files) {
    if (ALLOW_FILES.has(file)) continue;
    const lines = stripComments(readFileSync(file, 'utf8')).split('\n');
    lines.forEach((line, idx) => {
      if (LITERAL.test(line)) {
        violations.push(`${relative(repoRoot, file)}:${idx + 1}: ${line.trim()}`);
      }
    });
  }
  assert.deepEqual(
    violations,
    [],
    `发现裸 biz-type 字面量（应改用 INVENTORY_BIZ_TYPES 常量）：\n${violations.join('\n')}`,
  );
});

test('INVENTORY_BIZ_TYPES 恰有 9 个值', () => {
  assert.equal(VALUES.length, 9);
});
