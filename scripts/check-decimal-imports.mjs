import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const SCAN_ROOT = join(ROOT, 'packages', 'money-kernel', 'src');
const violations = [];

function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) {
      if (name === 'node_modules') continue;
      walk(p);
    } else if (name.endsWith('.ts') && !name.endsWith('.test.ts') && name !== 'decimal.ts') {
      const text = readFileSync(p, 'utf8');
      const rel = relative(ROOT, p).replace(/\\/g, '/');
      text.split(/\r?\n/).forEach((line, i) => {
        const isValueImport = /^\s*import\s+/.test(line) && !/^\s*import\s+type\b/.test(line) && /from ['"]decimal\.js['"]/.test(line);
        if (isValueImport) {
          violations.push(rel + ':' + (i + 1) + ' 值导入 decimal.js（仅 decimal.ts 允许值导入，其余用 import type）');
        }
      });
    }
  }
}

walk(SCAN_ROOT);

if (violations.length) {
  console.error('[check-decimal-imports] ' + violations.length + ' 处违规：');
  for (const v of violations) console.error('  ' + v);
  process.exit(1);
}
console.log('[check-decimal-imports] clean（decimal.js 值导入仅限 decimal.ts）');
