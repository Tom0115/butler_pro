import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const SCAN_ROOTS = [join(ROOT, 'server', 'src'), join(ROOT, 'client', 'src')];
const PATTERNS = [
  { re: /\.toDecimal\(\)\s*\.toFixed\s*\(/g, msg: '.toDecimal().toFixed()' },
  { re: /\.toDecimal\(\)\s*\.toNumber\s*\(/g, msg: '.toDecimal().toNumber()' },
  { re: /\.toRatio\(\)\s*\.toFixed\s*\(/g, msg: '.toRatio().toFixed()' },
];
const violations = [];

function walk(dir) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of entries) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) {
      if (name === 'generated' || name === 'node_modules') continue;
      walk(p);
    } else if (/\.(ts|vue)$/.test(name) && !/\.test\.ts$/.test(name)) {
      const text = readFileSync(p, 'utf8');
      const rel = relative(ROOT, p).replace(/\\/g, '/');
      for (const { re, msg } of PATTERNS) {
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(text)) !== null) {
          const line = text.slice(0, m.index).split('\n').length;
          violations.push(rel + ':' + line + ' ' + msg + ' 绕过 toWire（金额/费率序列化一律 toWire）');
        }
      }
    }
  }
}

for (const root of SCAN_ROOTS) walk(root);

if (violations.length) {
  console.error('[check-money-format] ' + violations.length + ' 处违规：');
  for (const v of violations) console.error('  ' + v);
  process.exit(1);
}
console.log('[check-money-format] clean（内核外无 toDecimal().toFixed/toNumber 绕过出口）');
