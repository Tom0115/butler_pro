import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const MODULES = join(ROOT, 'server', 'src', 'modules');
const violations = [];

function walk(dir) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    const stat = statSync(path);
    if (stat.isDirectory()) {
      if (entry === 'generated' || entry === 'node_modules' || entry === '__tests__') continue;
      walk(path);
    } else if (path.endsWith('.ts') && !path.endsWith('.test.ts') && !path.endsWith('.d.ts')) {
      const text = readFileSync(path, 'utf8');
      const lines = text.split('\n');
      lines.forEach((line, index) => {
        if (/\$transaction\s*\(/.test(line)) {
          violations.push({ path, line: index + 1 });
        }
      });
    }
  }
}

walk(MODULES);
if (violations.length > 0) {
  for (const violation of violations) {
    console.error(`[check-tx-usage] ${violation.path}:${violation.line} — 业务模块禁止直接 prisma.$transaction，请使用 withWriteTx / withIdempotency / withBusinessTx`);
  }
  process.exit(1);
}
console.log('[check-tx-usage] OK：业务模块无直接 $transaction');