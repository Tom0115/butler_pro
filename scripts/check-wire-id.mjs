import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const violations = [];

const ID_TOKEN = /\b(?:ids?|[A-Za-z]+Ids?)\b/;
const ALLOW_BIGINT = new Set([
  'server/src/common/utils/wire-id.ts',
  'server/src/modules/product/item/product-code-dispenser.ts',
]);

function walk(dir, out) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'generated') continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (name.endsWith('.ts') || name.endsWith('.vue')) out.push(p);
  }
}

function checkServer(file) {
  if (file.endsWith('.test.ts')) return;
  const rel = relative(ROOT, file).replace(/\\/g, '/');
  if (ALLOW_BIGINT.has(rel)) return;
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  lines.forEach((line, i) => {
    if (/^\s*(?:\/\/|\*|\/\*)/.test(line)) return;
    if (/\bBigInt\s*\(/.test(line)) {
      violations.push(`${rel}:${i + 1} id 语义散写 BigInt——入库走 toDbId（wire-id.ts），仅 P 码水位允许`);
      return;
    }
    const m = line.match(/\b(?:Number|parseInt)\s*\(([^)]*)\)/);
    if (m && ID_TOKEN.test(m[1])) {
      violations.push(`${rel}:${i + 1} 对 id 做 Number/parseInt——wire id 是十进制字符串，直接传或走 toDbId`);
    }
  });
}

function checkClient(file) {
  if (file.endsWith('.test.ts')) return;
  const rel = relative(ROOT, file).replace(/\\/g, '/');
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  lines.forEach((line, i) => {
    if (/^\s*(?:\/\/|\*|\/\*)/.test(line)) return;
    if (/Number\s*\(\s*route\.params/.test(line)) {
      violations.push(`${rel}:${i + 1} 路由参数 id 不要 Number()——它是字符串，原样使用`);
      return;
    }
    if (/\bparseInt\s*\(/.test(line)) {
      violations.push(`${rel}:${i + 1} 客户端禁止 parseInt（id 是字符串，不做数值化）`);
      return;
    }
    const m = line.match(/\bNumber\s*\(([^)]*)\)/);
    if (m && ID_TOKEN.test(m[1])) {
      violations.push(`${rel}:${i + 1} 对 id 做 Number()——id 是不透明字符串`);
    }
  });
}

const serverFiles = [];
walk(join(ROOT, 'server', 'src'), serverFiles);
for (const file of serverFiles) checkServer(file);

const clientFiles = [];
walk(join(ROOT, 'client', 'src'), clientFiles);
for (const file of clientFiles) checkClient(file);

if (violations.length) {
  console.error('[check-wire-id] ' + violations.length + ' 处违规：');
  for (const v of violations) console.error('  ' + v);
  process.exit(1);
}
console.log('[check-wire-id] clean（wire id 全链路字符串，BigInt 仅限 wire-id 与 P 码水位）');
