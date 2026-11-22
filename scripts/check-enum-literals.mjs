import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const SCAN_ROOTS = [join(ROOT, 'server', 'src'), join(ROOT, 'client', 'src')];

const STATUS_VALUES = new Set([
  'enabled',
  'disabled',
  'completed',
  'cancelled',
  'invoiced',
  'none',
  'cash',
  'credit',
  'sale',
  'purchase',
  'valid',
  'warning',
  'error',
  'imported',
  'failed',
  'skipped',
  'skip',
  'already',
  'missing',
  'referenced',
  'has_stock',
  'has_records',
  'manage',
  'picker',
  'ok',
  'down',
  'warned',
  'negative',
  'low',
  'high',
  'normal',
  'in',
  'zero',
  'init',
  'purchase_in',
  'sale_out',
  'sale_return',
  'adjust',
  'reverse_sale',
  'reverse_purchase',
  'reverse_return',
]);

const BIZ_TYPE_VALUES = new Set([
  'init',
  'purchase_in',
  'sale_out',
  'sale_return',
  'adjust',
  'reverse_sale',
  'reverse_purchase',
  'reverse_return',
]);

const JUDGED_FIELD = /(?:status|invoiceStatus|settlement|target|bizType|severity|duplicatePolicy|policy|reason|reasonCode|surface|db|warning|warningType|stock|mode|block)\s*(?:===|!==|==|!=)\s*'([^']+)'/g;
const BIZ_TYPE_CASE = /case\s+'([^']+)'\s*:/g;

const violations = [];

function skipped(relPath, name) {
  if (name.endsWith('.test.ts') || name.endsWith('.spec.ts')) return true;
  if (relPath.includes('/__tests__/') || relPath.includes('/generated/')) return true;
  if (relPath.startsWith('client/src/pages/dev/')) return true;
  return false;
}

function checkFile(absPath) {
  const rel = relative(ROOT, absPath).replace(/\\/g, '/');
  const text = readFileSync(absPath, 'utf8');
  text.split(/\r?\n/).forEach((line, index) => {
    for (const match of line.matchAll(JUDGED_FIELD)) {
      if (STATUS_VALUES.has(match[1])) {
        violations.push(`${rel}:${index + 1} 枚举判断用字面量 '${match[1]}'——改契约常量`);
      }
    }
    for (const match of line.matchAll(BIZ_TYPE_CASE)) {
      if (BIZ_TYPE_VALUES.has(match[1])) {
        violations.push(`${rel}:${index + 1} 流水类型 case '${match[1]}'——改 INVENTORY_BIZ_TYPES`);
      }
    }
  });
}

function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    const rel = relative(ROOT, p).replace(/\\/g, '/');
    if (st.isDirectory()) {
      if (name === 'node_modules' || skipped(rel + '/', name)) continue;
      walk(p);
    } else if (/\.(ts|tsx|vue)$/.test(name) && !skipped(rel, name)) {
      checkFile(p);
    }
  }
}

for (const root of SCAN_ROOTS) walk(root);

if (violations.length) {
  console.error(`[check-enum-literals] ${violations.length} 处违规：`);
  for (const v of violations) console.error('  ' + v);
  process.exit(1);
}
console.log('[check-enum-literals] clean（状态/结算/价格目标/流水类型判断全部走契约常量）');
