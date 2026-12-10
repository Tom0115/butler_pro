import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname, relative } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = join(root, 'client/src');

const NUMERIC_MAX_RE = /(?<![\w-]):?max-?(?:length|count)\s*=\s*["']\d+["']/g;
const ANY_MAX_RE = /max-?(?:length|count)/;

function walk(dir, out) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else if (/\.(vue|ts|tsx)$/.test(entry.name)) out.push(p);
  }
  return out;
}

const files = walk(srcDir, []);
if (files.length === 0) {
  console.error('[check-client-maxlength] client/src 扫描集为空——目录被搬走或扫描器失效');
  process.exit(1);
}

const errors = [];
let withAttr = 0;
for (const file of files) {
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  let hit = false;
  for (let i = 0; i < lines.length; i++) {
    if (!ANY_MAX_RE.test(lines[i])) continue;
    hit = true;
    for (const m of lines[i].matchAll(NUMERIC_MAX_RE)) {
      errors.push(`${relative(root, file)}:${i + 1} 数字限长字面量「${m[0]}」——maxlength/max-count 必须绑定 @butler/api-contracts 常量（TEXT_LIMITS.* / *_NAME_MAX / 域常量，坑 240）`);
    }
  }
  if (hit) withAttr++;
}

if (withAttr === 0) {
  console.error('[check-client-maxlength] 扫描面异常：0 个文件含 maxlength/max-count 绑定，扫描器失效');
  process.exit(1);
}

if (errors.length) {
  console.error('[check-client-maxlength] client 限长数字字面量未收编：');
  for (const e of errors) console.error(` - ${e}`);
  process.exit(1);
}
console.log(`[check-client-maxlength] OK — 扫描 ${files.length} 个文件（${withAttr} 个含限长绑定），数字字面量 0 处`);
