import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const roots = ['server/src'];
const skipDirs = new Set(['__tests__', 'generated', 'dist', 'node_modules']);
const patterns = [
  {
    re: /regexp_replace\(\s*lower\(\s*name\s*\)/i,
    msg: '禁止用 regexp_replace(lower(name)) 做排序档归一（应比较已持久化的 name_norm 列）',
  },
  {
    re: /CASE WHEN name\s*(?:=|LIKE)\s/i,
    msg: '禁止对原始 name 列做精确/前缀比较（应比较 name_norm 列）',
  },
  {
    re: /CASE WHEN spec\s*(?:=|LIKE)\s/i,
    msg: '禁止对原始 spec 列做精确/前缀比较（应比较 spec_norm 列）',
  },
];

const violations = [];

function walk(dir) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      if (skipDirs.has(entry)) continue;
      walk(full);
    } else if (entry.endsWith('.ts')) {
      const lines = readFileSync(full, 'utf-8').split('\n');
      lines.forEach((line, i) => {
        for (const p of patterns) {
          if (p.re.test(line)) {
            violations.push({ file: full, line: i + 1, text: line.trim(), msg: p.msg });
          }
        }
      });
    }
  }
}

for (const root of roots) walk(root);

if (violations.length > 0) {
  console.error('✗ 排序档归一护栏失败：检测到对原始 name 列做排序归一，应改用 name_norm 列。');
  for (const v of violations) {
    console.error(`  ${v.file}:${v.line}  ${v.text}\n    → ${v.msg}`);
  }
  process.exit(1);
}
console.log('✓ 排序档归一护栏通过：排序档只比较 name_norm');
