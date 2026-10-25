// 注释风格守护（挂 pnpm lint；2026-10-25，后端注释清理收口）
// 规则一：server 生产码禁止单行 /** */——单行注释一律 //（2026-09-06 用户约束；
//          2026-10-25 全量转换 141 处后存量为零，本检查防回潮）。
// 规则二：server 生产码禁止 @deprecated 标注——废弃/过渡语义靠文档与命名表达，
//          VSCode 的「已弃用」提示是噪声（同一约束条款）。
// 豁免：generated/、*.test.ts（测试文件存量未清，注释形态另行处理）；
//          client 与 packages 的同型存量未迁移，暂不扩面——扩面前须先全量
//          转换，否则 lint 即红。
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const SCAN_ROOT = join(ROOT, 'server', 'src');
const violations = [];

function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) {
      if (name === 'generated' || name === 'node_modules') continue;
      walk(p);
    } else if (name.endsWith('.ts') && !name.endsWith('.test.ts')) {
      const rel = relative(ROOT, p).replace(/\\/g, '/');
      const text = readFileSync(p, 'utf8');
      text.split(/\r?\n/).forEach((line, i) => {
        if (/^\s*\/\*\*.*\*\/\s*$/.test(line)) {
          violations.push(
            `${rel}:${i + 1} 单行 /** */ 注释（单行注释一律 //；跨行说明用多行块）`,
          );
        }
        if (line.includes('@deprecated')) {
          violations.push(
            `${rel}:${i + 1} @deprecated 标注（废弃语义靠文档与命名表达）`,
          );
        }
      });
    }
  }
}

walk(SCAN_ROOT);

if (violations.length) {
  console.error(`[check-comment-style] ${violations.length} 处违规：`);
  for (const v of violations) console.error('  ' + v);
  process.exit(1);
}
console.log('[check-comment-style] clean（server 生产码零单行 /** */、零 @deprecated）');
