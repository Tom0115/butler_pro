import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const SRC = join(ROOT, 'server', 'src');
const violations = [];

function matchParen(src, openIdx) {
  let depth = 0;
  for (let i = openIdx; i < src.length; i++) {
    const c = src[i];
    if (c === '(') depth++;
    else if (c === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return src.length - 1;
}

function matchBrace(src, openIdx) {
  let depth = 0;
  for (let i = openIdx; i < src.length; i++) {
    const c = src[i];
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return src.length - 1;
}

function topLevelKeys(body) {
  let depth = 0;
  let seg = '';
  const segs = [];
  for (const ch of body) {
    if (ch === '{' || ch === '(' || ch === '[') depth++;
    else if (ch === '}' || ch === ')' || ch === ']') depth--;
    if (ch === ',' && depth === 0) {
      segs.push(seg);
      seg = '';
    } else seg += ch;
  }
  if (seg.trim()) segs.push(seg);
  return segs
    .map((s) => {
      const m = s.match(/^\s*([A-Za-z0-9_]+)\s*:/);
      return m ? m[1] : null;
    })
    .filter((k) => k != null);
}

function lineOf(src, pos) {
  return src.slice(0, pos).split('\n').length;
}

function scan(file) {
  const src = readFileSync(file, 'utf8');

  let idx = 0;
  while ((idx = src.indexOf('Promise.all(', idx)) !== -1) {
    const open = src.indexOf('(', idx);
    const end = matchParen(src, open);
    const inner = src.slice(open + 1, end);
    if (/\btx\.[A-Za-z0-9_]+\.\w+\(/.test(inner)) {
      violations.push({
        file,
        line: lineOf(src, idx),
        rule: '事务内 Promise.all 并发 tx 查询（改顺序 await）',
      });
    }
    idx = end;
  }

  const incRe = /include\s*:\s*\{/g;
  let m;
  while ((m = incRe.exec(src))) {
    const start = incRe.lastIndex - 1;
    const end = matchBrace(src, start);
    const body = src.slice(start + 1, end);
    if (topLevelKeys(body).length >= 3) {
      const before = src.slice(Math.max(0, start - 200), start);
      const inTx = /tx\.[A-Za-z0-9_]+\.\w+\([^;]*$/.test(before);
      const isWrite = /\.(create|createMany|update|updateMany|upsert)\s*\([^;]*$/.test(before);
      if (inTx || isWrite) {
        violations.push({
          file,
          line: lineOf(src, start),
          rule: '单条查询 ≥3 个 include 且位于事务/写操作内（拆成 ≤2 + 顺序查询）',
        });
      }
    }
    incRe.lastIndex = end;
  }
}

function walk(dir) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    const s = statSync(p);
    if (s.isDirectory()) {
      if (e === 'generated' || e === 'node_modules') continue;
      walk(p);
    } else if (p.endsWith('.ts') && !p.endsWith('.d.ts') && !p.endsWith('.test.ts')) {
      scan(p);
    }
  }
}

walk(SRC);

if (violations.length) {
  for (const v of violations) {
    console.error(`[check-pg-tx-concurrency] ${v.file}:${v.line} — ${v.rule}`);
  }
  console.error(`[check-pg-tx-concurrency] FAILED: ${violations.length} 处可能触发 pg@9 弃用警告的写法`);
  process.exit(1);
}
console.log('[check-pg-tx-concurrency] OK：无事务内并发查询 / 事务内 ≥3 include');
