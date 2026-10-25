// 防回潮守护（随 pnpm test:packages）：同一文件内引用同一组枚举值的 z.enum 至多一个实例
// （全域已收敛为文件内单实例）。出现任何重复即在断言消息里点名文件与实参。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

test('同一文件内同一组 z.enum 实参不重复', () => {
  const srcDir = fileURLToPath(new URL('.', import.meta.url));
  const walk = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const p = path.join(dir, e.name);
      return e.isDirectory() ? walk(p) : p.endsWith('.ts') && !p.endsWith('.test.ts') ? [p] : [];
    });

  const dups: string[] = [];
  for (const file of walk(srcDir)) {
    const rel = path.relative(srcDir, file).split(path.sep).join('/');
    const counts = new Map<string, number>();
    for (const m of fs.readFileSync(file, 'utf8').matchAll(/z\.enum\(\[([^\]]+)\]\)/g)) {
      const key = m[1].replace(/\s+/g, '');
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    for (const [key, n] of counts) if (n > 1) dups.push(`${rel} ×${n}: ${key}`);
  }
  assert.deepEqual(dups, [], '同文件出现重复 z.enum 实参——应收敛为文件内单实例引用');
});
