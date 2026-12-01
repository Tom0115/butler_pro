import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const SCAN_DIR = join(ROOT, 'server', 'scripts');
const DERIVED_SQL = ['search_text', 'name_norm', 'spec_norm', 'dup_key'];
const DERIVED_PRISMA = ['searchText', 'nameNorm', 'specNorm', 'dupKey'];
const MIN_RAW_GUARDED = 7;
const MIN_PRISMA_GUARDED = 2;

const violations = [];
let rawGuarded = 0;
let prismaGuarded = 0;
let filesWithGuard = 0;

function lineOf(text, index) {
  return text.slice(0, index).split(/\r?\n/).length;
}

function relOf(path) {
  return relative(ROOT, path).replace(/\\/g, '/');
}

function sqlLiterals(text) {
  const out = [];
  const re = /`(?:[^`\\]|\\.)*`|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g;
  for (const m of text.matchAll(re)) out.push({ literal: m[0], index: m.index ?? 0 });
  return out;
}

const backfillFiles = readdirSync(SCAN_DIR).filter((name) => /^backfill-.*\.ts$/.test(name));

for (const name of backfillFiles) {
  const path = join(SCAN_DIR, name);
  const text = readFileSync(path, 'utf8');
  const rel = relOf(path);
  let touched = false;

  for (const { literal, index } of sqlLiterals(text)) {
    if (!/\bUPDATE\b/i.test(literal) || !/\bSET\b/i.test(literal)) continue;
    const column = DERIVED_SQL.find((col) => new RegExp(`\\b${col}\\b`, 'i').test(literal));
    if (!column) continue;
    touched = true;
    if (/IS NOT DISTINCT FROM/i.test(literal)) {
      rawGuarded += 1;
      continue;
    }
    violations.push(
      `${rel}:${lineOf(text, index)} 派生列 ${column} 的 UPDATE 未条件化——必须写 WHERE id = … AND ${column} IS NOT DISTINCT FROM <读取到的旧值>，否则并发改名/改规格后会被写回旧值`,
    );
  }

  for (const field of DERIVED_PRISMA) {
    const dataWrite = new RegExp(`data:\\s*\\{[\\s\\S]{0,120}?\\b${field}\\b`).test(text);
    if (!dataWrite) continue;
    touched = true;
    if (new RegExp(`\\.update\\(\\s*\\{[\\s\\S]{0,200}?data:\\s*\\{[\\s\\S]{0,120}?\\b${field}\\b`).test(text)) {
      violations.push(
        `${rel} 用单行 .update() 写派生列 ${field}——行被并发删除时抛 P2025 打断整批、且无法条件命中；改用 .updateMany() + where 带同一列的旧值`,
      );
      continue;
    }
    if (!new RegExp(`\\.updateMany\\(`).test(text) || !new RegExp(`where:\\s*\\{[^}]*\\b${field}\\b`).test(text)) {
      violations.push(
        `${rel} 的 ${field} 写入缺少旧值条件——updateMany 的 where 必须带 ${field}: <读取到的旧值>，0 行即跳过`,
      );
      continue;
    }
    prismaGuarded += 1;
  }

  if (touched) filesWithGuard += 1;
}

if (rawGuarded < MIN_RAW_GUARDED) {
  violations.push(
    `条件化 UPDATE 只识别到 ${rawGuarded} 处（下限 ${MIN_RAW_GUARDED}）——检查器或脚本解析失效，先修本检查再提交`,
  );
}
if (prismaGuarded < MIN_PRISMA_GUARDED) {
  violations.push(
    `Prisma 条件写只识别到 ${prismaGuarded} 处（下限 ${MIN_PRISMA_GUARDED}）——检查器或脚本解析失效，先修本检查再提交`,
  );
}

if (violations.length) {
  console.error(`[check-backfill-derived-guard] ${violations.length} 处违规（${filesWithGuard} 个回填脚本）：`);
  for (const v of violations) console.error('  ' + v);
  process.exit(1);
}
console.log(
  `[check-backfill-derived-guard] clean（${filesWithGuard} 个回填脚本：条件化 UPDATE ${rawGuarded} 处、Prisma 条件写 ${prismaGuarded} 处）`,
);
