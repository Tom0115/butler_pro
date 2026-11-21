import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const SCAN_ROOT = join(ROOT, 'packages', 'api-contracts', 'src');
const violations = [];

const ID_OR_VERSION = /(?:^|[^A-Za-z])[A-Za-z]*[Ii]d\??\s*:\s*z\.number\(|(?:^|[^A-Za-z])[A-Za-z]*[Vv]ersion\??\s*:\s*z\.number\(/;

function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) {
      if (name === 'node_modules') continue;
      walk(p);
    } else if (name.endsWith('.ts') && !name.endsWith('.test.ts') && p !== join(SCAN_ROOT, 'core', 'number-field.ts')) {
      const text = readFileSync(p, 'utf8');
      const rel = relative(ROOT, p).replace(/\\/g, '/');
      text.split(/\r?\n/).forEach((line, i) => {
        if (ID_OR_VERSION.test(line)) {
          violations.push(rel + ':' + (i + 1) + ' id/version 语义字段散写 z.number——必须走 number-field.ts 的 idField/versionField 家族（散写会缺 positive/int/max 约束）');
        }
      });
    }
  }
}

walk(SCAN_ROOT);

if (violations.length) {
  console.error('[check-id-field] ' + violations.length + ' 处违规：');
  for (const v of violations) console.error('  ' + v);
  process.exit(1);
}
console.log('[check-id-field] clean（id/version 语义字段全部走 number-field 家族）');
