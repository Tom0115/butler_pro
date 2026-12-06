import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const SCAN_ROOTS = ['packages', 'server/src', 'server/scripts', 'client/src', 'e2e', 'scripts'];
const SKIP_DIR = /^(?:node_modules|dist|generated|test-results|playwright-report|out(?:-.*)?)$/;
const SOURCE_EXT = /\.(?:ts|vue|mts|cts|mjs|cjs|js)$/;
const MIN_SCANNED_FILES = 300;
const DECIMAL_MODULE = 'decimal.js';
const KERNEL_MODULE = '@butler/money-kernel';
const DECIMAL_OWNER = 'packages/money-kernel/src/decimal.ts';
const LOW_LEVEL_NAMES = new Set(['MoneyDecimal', 'dec']);
const LOW_LEVEL_USERS = new Set(['client/src/utils/money.ts', 'client/src/utils/money-input.ts']);
const MODULE_RE = /\b(?:import|export)\s+(type\s+)?([\w$*{},\s]*?)\s*from\s*['"]([^'"]+)['"]/g;
const LOAD_RE = /\b(?:require\s*\(\s*|import\s*\(\s*|import\s*)['"]decimal\.js['"]/g;
const DECIMAL_METHOD_RE = /\.(plus|minus|negated|times|div|mul|toDecimalPlaces|toSignificantDigits|comparedTo|clampedTo|dividedToIntegerBy|toFraction|truncated|decimalPlaces)\s*\(/;
const CONFIG_CALL_RE = /\b(?:MoneyDecimal|Decimal)\s*\.\s*(?:clone|set|config)\s*\(/;

const violations = [];
const files = [];

function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (!statSync(p).isDirectory()) {
      if (SOURCE_EXT.test(name)) files.push(p);
      continue;
    }
    if (!SKIP_DIR.test(name) && !name.startsWith('.')) walk(p);
  }
}

function lineOf(text, index) {
  let line = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

function lineText(text, index) {
  const start = text.lastIndexOf('\n', index - 1) + 1;
  return text.slice(start, text.indexOf('\n', index) === -1 ? undefined : text.indexOf('\n', index));
}

function isCommentLine(line) {
  const t = line.trimStart();
  return t.startsWith('//') || t.startsWith('*') || t.startsWith('/*');
}

function namedSpecifiers(spec) {
  const open = spec.indexOf('{');
  if (open === -1) return [];
  const close = spec.lastIndexOf('}');
  return spec
    .slice(open + 1, close)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => {
      const typeOnly = /^type\s+/.test(item);
      const source = item.replace(/^type\s+/, '').split(/\s+as\s+/)[0].trim();
      return { name: source, typeOnly };
    });
}

for (const root of SCAN_ROOTS) walk(join(ROOT, root));

for (const file of files) {
  const rel = relative(ROOT, file).replace(/\\/g, '/');
  const isTest = /\.test\.ts$/.test(rel);
  const inKernel = rel.startsWith('packages/money-kernel/src/');
  const text = readFileSync(file, 'utf8');

  for (const m of text.matchAll(MODULE_RE)) {
    const [, typeOnly, specifiers, moduleName] = m;
    if (moduleName !== DECIMAL_MODULE && moduleName !== KERNEL_MODULE) continue;
    const line = lineOf(text, m.index);
    if (isCommentLine(lineText(text, m.index))) continue;
    if (moduleName === DECIMAL_MODULE) {
      if (!typeOnly && !isTest && rel !== DECIMAL_OWNER) {
        violations.push(`${rel}:${line} 值导入 decimal.js（仅 ${DECIMAL_OWNER} 允许，其余 import type 或走内核/适配层）`);
      }
      continue;
    }
    if (typeOnly) continue;
    for (const spec of namedSpecifiers(specifiers)) {
      if (!LOW_LEVEL_NAMES.has(spec.name) || spec.typeOnly || isTest || inKernel || LOW_LEVEL_USERS.has(rel)) continue;
      violations.push(`${rel}:${line} 直引内核底层件 ${spec.name}（仅 ${[...LOW_LEVEL_USERS].join('、')} 允许，页面走 utils/money 的函数）`);
    }
  }

  for (const m of text.matchAll(LOAD_RE)) {
    if (isTest || rel === DECIMAL_OWNER) continue;
    violations.push(`${rel}:${lineOf(text, m.index)} 直接加载 decimal.js（仅 ${DECIMAL_OWNER} 允许）`);
  }

  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    if (isCommentLine(line)) return;
    if (!isTest && rel !== DECIMAL_OWNER && CONFIG_CALL_RE.test(line)) {
      violations.push(`${rel}:${i + 1} 改动 Decimal 配置（clone/set/config 会让舍入口径漂移，唯一来源是内核 decimal.ts）`);
    }
    if (isTest || inKernel || LOW_LEVEL_USERS.has(rel)) return;
    const method = line.match(DECIMAL_METHOD_RE);
    if (method) {
      violations.push(`${rel}:${i + 1} 直调 Decimal 算术方法 .${method[1]}(（金额算术走 @butler/money-kernel 或 client/src/utils/money）`);
    }
  });
}

if (files.length < MIN_SCANNED_FILES) {
  console.error(`[check-decimal-imports] 扫描面异常：只扫到 ${files.length} 个源文件（下限 ${MIN_SCANNED_FILES}），扫描根可能搬了目录`);
  process.exit(1);
}
if (violations.length) {
  console.error(`[check-decimal-imports] ${violations.length} 处违规（扫描 ${files.length} 个源文件）：`);
  for (const v of violations) console.error('  ' + v);
  process.exit(1);
}
console.log(
  `[check-decimal-imports] clean（扫描 ${files.length} 个源文件：decimal.js 值导入仅限 ${DECIMAL_OWNER}，MoneyDecimal/dec 与 Decimal 算术仅限内核与 ${[...LOW_LEVEL_USERS].join('、')}）`,
);
