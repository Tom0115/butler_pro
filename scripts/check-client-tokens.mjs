import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const SCAN_ROOT = join(ROOT, 'client', 'src');
const LEGAL_HEX_DIR = join(SCAN_ROOT, 'styles');
const violations = [];

const HEX_RE = /#[0-9a-fA-F]{3,8}\b/;
const PALETTE_CLASS_RE =
  /\b(?:bg|text|border|ring|fill|stroke|from|to|via|decoration|outline|accent|caret)-(?:zinc|slate|gray|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b/;
const BLACKWHITE_CLASS_RE = /\b(?:bg|text)-white\b|\b(?:bg|text)-black\b/;
const SHADOW_LITERAL_RE = /shadow-\[(?!var\()|box-shadow\s*:/;
const FONT_ARBITRARY_RE = /text-\[\d+px\]/;
const RHYTHM_ARBITRARY_RE = /\b(?:p|px|py|pt|pb|pl|pr|ps|pe|m|mx|my|mt|mb|ml|mr|ms|me|gap|gap-x|gap-y)-\[\d+(?:px|rem)\]/;
const FONT_EXCEPTIONS = new Set(['text-[40px]']);
const ROUNDED_TOKEN_RE = /\brounded(?:-[a-z0-9[\](){}./%!?<>*+-]*)*/g;
const ROUNDED_ALLOWED_RE = /^rounded(?:-(?:tl|tr|bl|br|[tblrse]))?-(?:minor|chip|control|container|overlay|full|none)$/;

function walk(dir, out) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) {
      if (name === 'node_modules') continue;
      walk(p, out);
    } else if (/\.(ts|vue|css)$/.test(name)) {
      out.push(p);
    }
  }
  return out;
}

const files = walk(SCAN_ROOT, []);

for (const p of files) {
  if (p.startsWith(LEGAL_HEX_DIR)) continue;
  if (/print/i.test(relative(SCAN_ROOT, p))) continue;
  const rel = relative(ROOT, p).replace(/\\/g, '/');
  const isStyleFile = /\.css$/.test(p);
  const rules = isStyleFile
    ? [['规则一 hex', HEX_RE]]
    : [
        ['规则一 hex', HEX_RE],
        ['规则二 色板族类', PALETTE_CLASS_RE],
        ['规则三 bg-white/text-white', BLACKWHITE_CLASS_RE],
        ['规则四 影字面量', SHADOW_LITERAL_RE],
        ['规则五 字号任意值', FONT_ARBITRARY_RE],
        ['规则六 节奏任意值', RHYTHM_ARBITRARY_RE],
      ];
  const text = readFileSync(p, 'utf8');
  text.split(/\r?\n/).forEach((line, i) => {
    for (const [rule, re] of rules) {
      if (rule === '规则五 字号任意值' && FONT_EXCEPTIONS.has(line.trim())) continue;
      if (re.test(line)) violations.push(`${rel}:${i + 1} ${rule}`);
    }
    if (!isStyleFile) {
      for (const m of line.matchAll(ROUNDED_TOKEN_RE)) {
        const after = line.slice(m.index + m[0].length, m.index + m[0].length + 1);
        if (after && /\w/.test(after)) continue;
        if (!ROUNDED_ALLOWED_RE.test(m[0])) violations.push(`${rel}:${i + 1} 规则七 圆角档外类名 ${m[0]}`);
      }
    }
  });
}

if (violations.length) {
  console.error(`[check-client-tokens] ${violations.length} 处违规（令牌三层之外禁散写，见 frontend.md §B 使用规则）：`);
  for (const v of violations) console.error('  ' + v);
  process.exit(1);
}
console.log('[check-client-tokens] clean（client/src 零散写 hex / 色板类 / 影与字号节奏任意值 / 圆角档外类名）');
