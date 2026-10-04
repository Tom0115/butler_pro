// 设计 token 守护（挂 pnpm lint，2026-10-04 样式架构统一的防回潮闸）
// 规则一：client/src 禁散写颜色 hex 与 black-alpha 阶——颜色唯一物理源是 styles/tokens.ts
// 规则二：client/src 禁 black 透明度阶工具类（text-black/45 等，应使用 zinc 阶）
// 规则三：.vue <style> 与 .css 禁「星号紧跟斜杠」的注释毒序列（提前闭合 CSS 注释、
//          毒化后续整条规则——坑 53，e2e 空态用例曾靠它抓获）
// 白名单：styles/ 目录（token 源头）；打印体系（物理墨/宋体有独立色彩规则，文档明确豁免）
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const SRC = join(ROOT, 'client', 'src');
const WHITELIST = [
  join(SRC, 'styles'), // token 唯一物理源与入口
  join(SRC, 'components', 'ui', 'print-paper-css.ts'), // 打印体系（物理墨规则独立）
  join(SRC, 'utils', 'print'),
  join(SRC, 'pages', 'sale', 'Print.vue'),
  join(SRC, 'pages', 'sale', 'PrintReturn.vue'),
  join(SRC, 'pages', 'inventory', 'StocktakePrint.vue'),
];
// hex 颜色：#rgb/#rgba/#rrggbb/#rrggbbaa（边界限定，避免误伤 #name 之类列 key）
const HEX_RE = /(?<![0-9a-zA-Z])#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?![0-9a-zA-Z])/;
const BLACK_ALPHA_RE = /(?:text|bg|border|ring|shadow|divide|from|to|via)-black\/\d+/;
const POISON_COMMENT_RE = /-\*\//;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(vue|ts|css)$/.test(name)) out.push(full);
  }
  return out;
}

const violations = [];
for (const file of walk(SRC)) {
  if (WHITELIST.some((w) => file === w || file.startsWith(w + '\\') || file.startsWith(w + '/'))) continue;
  const text = readFileSync(file, 'utf8');
  const rel = relative(ROOT, file);
  text.split(/\r?\n/).forEach((line, i) => {
    if (HEX_RE.test(line)) violations.push(`${rel}:${i + 1} 散写颜色 hex（颜色唯一源 = styles/tokens.ts）: ${line.trim().slice(0, 90)}`);
    if (BLACK_ALPHA_RE.test(line)) violations.push(`${rel}:${i + 1} black 透明度阶（应使用 zinc 阶）: ${line.trim().slice(0, 90)}`);
  });
  // 注释毒序列只查样式区（模板/script 里的正则量词 -*/ 是合法语法）
  if (file.endsWith('.css')) {
    const lineIdx = text.split(/\r?\n/).findIndex((l) => POISON_COMMENT_RE.test(l));
    if (lineIdx >= 0) violations.push(`${rel}:${lineIdx + 1} CSS 注释毒序列（星号紧跟斜杠会提前闭合注释，坑 53）`);
  } else if (file.endsWith('.vue')) {
    const styleBlocks = [...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)];
    for (const m of styleBlocks) {
      const before = text.slice(0, m.index);
      const baseLine = before.split(/\r?\n/).length;
      m[1].split(/\r?\n/).forEach((line, i) => {
        if (POISON_COMMENT_RE.test(line)) violations.push(`${rel}:${baseLine + i} CSS 注释毒序列（星号紧跟斜杠会提前闭合注释，坑 53）`);
      });
    }
  }
}

if (violations.length) {
  console.error(`[check-design-tokens] ${violations.length} 处违规：`);
  for (const v of violations) console.error('  ' + v);
  process.exit(1);
}
console.log('[check-design-tokens] clean');
