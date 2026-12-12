// 设计 token 守护（挂 pnpm lint，防回潮闸；2026-10-07 架构重立后升 v2；
// 2026-12-12 扩为双客户端：client 与 client-next 各扫各的 token 源与生成物）
// 规则一：client/src 与 client-next/src 禁散写颜色 hex 与 black-alpha 阶——颜色唯一物理源是各自的 styles/tokens/
// 规则二：禁 black 透明度阶工具类（text-black/45 等，应使用语义 token）
// 规则三：.vue <style> 与 .css 禁「星号紧跟斜杠」的注释毒序列（提前闭合 CSS 注释、
//          毒化后续整条规则——坑 53，e2e 空态用例曾靠它抓获）
// 规则四：生成物新鲜度——各客户端 styles/theme-vars.css 必须与自己的 styles/tokens/ 派生结果一致
//          （改 tokens 忘了 pnpm tokens:build = 红；dev 下 vite 插件会自动再生成）
// 规则五：var 名白名单——src 引用的 var(--bp-…) 与 var(--tbl-…) 必须在各自
//          theme-vars.css 声明清单内（拼写错 = 静默失效、错色/错刻度难查）
// 规则六：禁色板类与 white/black 亮色类——中性/状态一律语义类（bg-surface、
//          text-body、border-line…）；色板是 tokens/ 的内部件，模板直写 = 绕过
//          语义层，换肤/暗色时会全站漏改（2026-10-07 语义收口，142 处 zinc 裸类清退）
// 规则七：间距节奏值禁任意值写法——--spacing: 4px 基准下刻度类（p-4=16px、py-0.5=2px）
//          即精确 px 且可读；节奏值（2/4/6/8/10/12/16/20/24/32）必须写刻度类，
//          任意值只留给结构常量（侧栏 100、头 64 等）（2026-10-07 P3 刻度对齐）
// 规则八：CSS border-radius 禁字面量——圆角四档是封闭清单（xs4/md8/lg12/xl16），
//          组件 CSS 一律 var(--bp-radius-*)；50% 圆形与 0 豁免
// 规则九：阴影字面量禁写——影四档封闭（xs/sm/md 微影三级 + overlay 弹层深投影），
//          模板只写 shadow-* 语义类（任意值括号只许 var 消费），CSS box-shadow 一律
//          var(--bp-shadow-*)；inset 结构性绘制与 none 豁免
// 规则十：tokens 推导完备性——各自 registry.ts 的分类规则 + 例外表从 semantic.ts
//          推导 --bp-*/--tbl-*。断言 tokens 各模块导出全部有 key 引用、key 可反向解析、
//          var 名与工具类名不重复、无未归类键、推导非空、文字色键禁 --color-text-* 前缀
// 规则十一：金额/数量的算术必须走 utils/money（Decimal），禁浮点取整与浮点累加
// 规则十二（2026-12-12）：组件库色阶禁止绕过适配层——业务代码禁 AntD 预设色名，
//          禁 @ant-design/colors，AntD token 名只允许出现在 styles/ 下
// 白名单：各客户端 styles/ 目录（token 源头）；client 的打印体系（物理墨/宋体独立规则）
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = join(import.meta.dirname, '..');
const REGISTRY_EXCLUDED = new Set(['tagDisabled']);

const CLIENTS = [
  {
    label: 'client',
    src: join(ROOT, 'client', 'src'),
    generator: 'client/scripts/generate-theme-vars.ts',
    whitelist: [
      join(ROOT, 'client', 'src', 'styles'),
      join(ROOT, 'client', 'src', 'components', 'ui', 'print-paper-css.ts'),
      join(ROOT, 'client', 'src', 'utils', 'print'),
      join(ROOT, 'client', 'src', 'pages', 'sale', 'Print.vue'),
      join(ROOT, 'client', 'src', 'pages', 'sale', 'PrintReturn.vue'),
      join(ROOT, 'client', 'src', 'pages', 'inventory', 'StocktakePrint.vue'),
      join(ROOT, 'client', 'src', 'pages', 'fund', 'Statement.vue'),
      join(ROOT, 'client', 'src', 'pages', 'fund', 'StatementPrint.vue'),
    ],
    moneyExempt: [
      join(ROOT, 'client', 'src', 'utils', 'money.ts'),
      join(ROOT, 'client', 'src', 'pages', 'dev', 'ProTableDemo.vue'),
    ],
  },
  {
    label: 'client-next',
    src: join(ROOT, 'client-next', 'src'),
    generator: 'client-next/scripts/generate-theme-vars.ts',
    whitelist: [join(ROOT, 'client-next', 'src', 'styles')],
    moneyExempt: [],
  },
];

// hex 颜色：#rgb/#rgba/#rrggbb/#rrggbbaa（边界限定，避免误伤 #name 之类列 key）
const HEX_RE = /(?<![0-9a-zA-Z])#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?![0-9a-zA-Z])/;
const BLACK_ALPHA_RE = /(?:text|bg|border|ring|shadow|divide|from|to|via)-black\/\d+/;
const POISON_COMMENT_RE = /-\*\//;
// 色板类：任意 tailwind 色系族名（含 zinc 中性与冷暖色）带阶数；变体前缀（hover: 等）
// 与透明度修饰一并命中。white/black 亮色类单列（bg-white→bg-surface、text-white→text-invert）
const PALETTE_FAMILIES =
  'zinc|slate|gray|stone|neutral|blue|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|indigo|violet|purple|fuchsia|pink|rose';
const PALETTE_CLASS_RE = new RegExp(
  `(?<![\\w:-])(?:bg|text|border|border-t|border-b|border-l|border-r|ring|shadow|divide|from|to|via|fill|stroke|outline|decoration|accent|caret)-(?:${PALETTE_FAMILIES})-\\d{2,3}(?:\\/\\d+)?(?![\\w-])`,
);
const WB_CLASS_RE = /(?<![\w:-])(?:bg|text|border|divide|ring)-(?:white|black)(?![\w-])/;
// 间距族任意值（节奏值集）：与 P3 codemod 同源的替换对
const SPACING_PREFIXES =
  'gap-x|gap-y|space-x|space-y|px|py|pt|pr|pb|pl|mx|my|mt|mr|mb|ml|gap|p|m';
const SPACING_ARBITRARY_RE = new RegExp(
  `(?<![\\w-])((?:${SPACING_PREFIXES})-)\\[(2|4|6|8|10|12|16|20|24|32)px\\]`,
);
// 圆角字面量：纯 px 值（不含 var()；50% 圆形与 0 起手的复合值不命中）
const RADIUS_LITERAL_RE = /border-radius:\s*[\d.]+px/;
// 阴影字面量：模板任意值 shadow-[…]（var 消费放行）+ CSS 外投影字面量（var/inset/none
// 放行——inset 是结构性绘制不属影档语义；transition: box-shadow 无冒号天然不命中）。
// 豁免词前保留 \s*（前瞻内吃空白）——否则 \s* 回溯到零宽位置会把 " inset" 当字面量
const SHADOW_ARBITRARY_RE = /shadow-\[(?!\s*var\()[^\]]+\]/;
const SHADOW_LITERAL_RE = /box-shadow:\s*(?!\s*(?:var\(|inset|none))/;
// src 引用的 var(--bp-…/--tbl-…) 名（--pt-* 是 ProTable 组件内部命名空间，不在辖内）
const VAR_REF_RE = /var\(\s*(--(?:bp|tbl)-[a-z0-9-]+)/g;
// 规则十一（2026-10-22）：金额/数量的算术必须走 utils/money（Decimal），
// 禁 `Number(x).toFixed(2)` 式浮点取整与 `Math.round(n * 100) / 100` 式手写 half-up。
const MONEY_ROUND_RE = /(?:Number|toNum|Number\.parseFloat)\s*\([^;]*?\)\s*\.\s*toFixed\(\s*2\s*\)|Math\.round\([^;]*?\*\s*100\s*\)\s*\/\s*100/;
// 规则十一之二（2026-10-22 补）：`reduce((acc,x) => acc + Number(x.qty))` 式浮点累加。
const MONEY_ACCUM_RE = /reduce\(\s*\([^)]*\)\s*=>\s*[^;]*?[-+][^;]*?(?:Number|toNum|Number\.parseFloat)\s*\(/;
// 规则十二（2026-12-12）：组件库色阶不得绕过适配层
const ANTD_PRESET_COLOR_RE = /\bcolor=["'](?:red|volcano|orange|gold|yellow|lime|green|cyan|blue|geekblue|purple|magenta|pink|grey|gray)["']/;
const ANTD_COLORS_IMPORT_RE = /from\s+['"]@ant-design\/colors['"]/;
const ANTD_TOKEN_NAME_RE = /\bcolor(?:Primary|Success|Warning|Error|Info|Bg|Text|Border|Fill|Split)[A-Za-z0-9]*\b/;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(vue|ts|css)$/.test(name)) out.push(full);
  }
  return out;
}

const violations = [];
const push = (client, message) => violations.push(`[${client.label}] ${message}`);

for (const client of CLIENTS) {
  const SRC = client.src;
  const themeVarsCss = (() => {
    try {
      return readFileSync(join(SRC, 'styles', 'theme-vars.css'), 'utf8');
    } catch {
      push(client, 'theme-vars.css 不存在（先跑 pnpm tokens:build）');
      return '';
    }
  })();

  const fresh = spawnSync(process.execPath, [client.generator, '--check'], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  if (fresh.status !== 0) {
    push(client, String(fresh.stderr || fresh.stdout || '生成器运行失败').trim());
  }

  const rootBlock = /:root\s*\{([\s\S]*?)\n\}/.exec(themeVarsCss)?.[1];
  if (!rootBlock) {
    push(client, 'theme-vars.css 解析不到 :root 块（生成物排版变了？同步改本脚本规则五解析器）');
  }
  const declaredVars = new Set(
    [...(rootBlock ?? '').matchAll(/(--[a-z][a-z0-9-]*)\s*:/g)].map((m) => m[1]),
  );

  let registryMod;
  let tokensMod;
  try {
    registryMod = await import(pathToFileURL(join(SRC, 'styles', 'tokens', 'registry.ts')).href);
    tokensMod = await import(pathToFileURL(join(SRC, 'styles', 'tokens', 'semantic.ts')).href);
  } catch (error) {
    push(client, `tokens 模块导入失败：${error instanceof Error ? error.message : String(error)}`);
    continue;
  }

  const registeredKeys = new Set();
  const seenVarNames = new Map();
  const seenUtils = new Map();
  for (const group of registryMod.themeVarGroups) {
    for (const v of group.vars) {
      registeredKeys.add(v.key);
      if (seenVarNames.has(v.name)) {
        push(client, `registry.ts 变量名重复：${v.name}（组「${group.title}」）`);
      }
      seenVarNames.set(v.name, true);
      if (v.util) {
        if (seenUtils.has(v.util)) {
          push(client, `registry.ts 工具类名重复：${v.util}（组「${group.title}」）`);
        }
        seenUtils.set(v.util, true);
        if (v.util.startsWith('--color-text-')) {
          push(
            client,
            `registry.ts ${v.name} 的工具类键 ${v.util} 会让类名变成 text-${v.util.slice(8)}（坑 57：文字色键必须裸名）`,
          );
        }
      }
    }
  }
  for (const group of registryMod.themeVarGroups) {
    if (group.title !== registryMod.UNCLASSIFIED_GROUP_TITLE) continue;
    for (const v of group.vars) {
      push(client, `tokens/semantic.ts 的 ${v.key} 无法归类进 registry.ts（补分类 match 或例外表）`);
    }
  }
  if (!registryMod.themeVarGroups.some((g) => g.vars.length > 0)) {
    push(client, 'registry.ts 推导结果为空（分类规则或 semantic.ts 导入失效）');
  }
  for (const [name, value] of Object.entries(tokensMod)) {
    if (REGISTRY_EXCLUDED.has(name)) continue;
    if (value !== null && typeof value === 'object') {
      for (const sub of Object.keys(value)) {
        if (!registeredKeys.has(`${name}.${sub}`)) {
          push(client, `tokens/semantic.ts 的 ${name}.${sub} 未推导出 var（registry.ts 分类规则/例外表漏了）`);
        }
      }
    } else if (!registeredKeys.has(name)) {
      push(client, `tokens/semantic.ts 的 ${name} 未推导出 var（registry.ts 分类规则/例外表漏了）`);
    }
  }
  for (const key of registeredKeys) {
    const [head, tail] = key.split('.');
    const resolved = tail === undefined ? tokensMod[head] : tokensMod[head]?.[tail];
    if (resolved === undefined) {
      push(client, `registry.ts 的 key「${key}」在 tokens 里解析不到（拼写错？值会静默变 undefined）`);
    }
  }

  for (const file of walk(SRC)) {
    if (
      client.whitelist.some(
        (w) => file === w || file.startsWith(w + '\\') || file.startsWith(w + '/'),
      )
    ) {
      continue;
    }
    const text = readFileSync(file, 'utf8');
    const rel = relative(ROOT, file);
    const moneyExempt =
      client.moneyExempt.some((w) => file === w) || file.endsWith('.test.ts');
    text.split(/\r?\n/).forEach((line, i) => {
      if (HEX_RE.test(line)) push(client, `${rel}:${i + 1} 散写颜色 hex（颜色唯一源 = styles/tokens/）: ${line.trim().slice(0, 90)}`);
      if (BLACK_ALPHA_RE.test(line)) push(client, `${rel}:${i + 1} black 透明度阶（应使用语义 token）: ${line.trim().slice(0, 90)}`);
      const pal = line.match(PALETTE_CLASS_RE);
      if (pal) push(client, `${rel}:${i + 1} 色板类 ${pal[0]}（中性/状态一律语义类，色板是 tokens/ 内部件）: ${line.trim().slice(0, 90)}`);
      const wb = line.match(WB_CLASS_RE);
      if (wb) push(client, `${rel}:${i + 1} 亮色类 ${wb[0]}（bg-white→bg-surface、text-white→text-invert）: ${line.trim().slice(0, 90)}`);
      const spa = line.match(SPACING_ARBITRARY_RE);
      if (spa) push(client, `${rel}:${i + 1} 间距节奏值任意值 ${spa[0]}（--spacing:4px 下写刻度类，如 p-[16px]→p-4；任意值只留结构常量）: ${line.trim().slice(0, 90)}`);
      const rad = line.match(RADIUS_LITERAL_RE);
      if (rad && !line.includes('var(')) push(client, `${rel}:${i + 1} 圆角字面量（圆角四档封闭清单，组件 CSS 一律 var(--bp-radius-*)；50% 圆形豁免）: ${line.trim().slice(0, 90)}`);
      const shArb = line.match(SHADOW_ARBITRARY_RE);
      if (shArb) push(client, `${rel}:${i + 1} 阴影任意值字面量 ${shArb[0]}（影四档封闭，写 shadow-xs/sm/md/overlay 语义类；任意值括号只许 var 消费）: ${line.trim().slice(0, 90)}`);
      const shLit = line.match(SHADOW_LITERAL_RE);
      if (shLit) push(client, `${rel}:${i + 1} 阴影字面量（影四档封闭，CSS 一律 var(--bp-shadow-*)；inset 结构性绘制豁免）: ${line.trim().slice(0, 90)}`);
      for (const m of line.matchAll(VAR_REF_RE)) {
        if (!declaredVars.has(m[1])) {
          push(client, `${rel}:${i + 1} 未声明的语义变量 var(${m[1]})（不在 theme-vars.css 清单内，拼写错会静默失效）`);
        }
      }
      if (!moneyExempt && !line.trimStart().startsWith('//') && MONEY_ROUND_RE.test(line)) {
        push(client, `${rel}:${i + 1} 金额/数量用浮点取整（应走 utils/money 的 moneyText/lineAmountText/sumText：Decimal half-up，与内核同口径）: ${line.trim().slice(0, 90)}`);
      }
      if (!moneyExempt && !line.trimStart().startsWith('//') && MONEY_ACCUM_RE.test(line)) {
        push(client, `${rel}:${i + 1} 金额/数量用浮点累加（应走 utils/money 的 sumText：Decimal 连加，尾差不进合计）: ${line.trim().slice(0, 90)}`);
      }
      if (ANTD_COLORS_IMPORT_RE.test(line)) {
        push(client, `${rel}:${i + 1} 禁止导入 @ant-design/colors（色阶唯一源 = styles/tokens/）: ${line.trim().slice(0, 90)}`);
      }
      const antdPreset = line.match(ANTD_PRESET_COLOR_RE);
      if (antdPreset) {
        push(client, `${rel}:${i + 1} AntD 预设色名 ${antdPreset[0]}（状态色只走语义常量/适配层）: ${line.trim().slice(0, 90)}`);
      }
      const isComment = /^\s*(?:\/\/|\/\*|\*)/.test(line);
      if (!isComment && !line.includes('styles') && ANTD_TOKEN_NAME_RE.test(line)) {
        push(client, `${rel}:${i + 1} AntD token 名只允许出现在 styles/ 适配层: ${line.trim().slice(0, 90)}`);
      }
    });
    if (file.endsWith('.css')) {
      const lineIdx = text.split(/\r?\n/).findIndex((l) => POISON_COMMENT_RE.test(l));
      if (lineIdx >= 0) push(client, `${rel}:${lineIdx + 1} CSS 注释毒序列（星号紧跟斜杠会提前闭合注释，坑 53）`);
    } else if (file.endsWith('.vue')) {
      const styleBlocks = [...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)];
      for (const m of styleBlocks) {
        const before = text.slice(0, m.index);
        const baseLine = before.split(/\r?\n/).length;
        m[1].split(/\r?\n/).forEach((line, i) => {
          if (POISON_COMMENT_RE.test(line)) push(client, `${rel}:${baseLine + i} CSS 注释毒序列（星号紧跟斜杠会提前闭合注释，坑 53）`);
        });
      }
    }
  }
}

if (violations.length) {
  console.error(`[check-design-tokens] ${violations.length} 处违规：`);
  for (const v of violations) console.error('  ' + v);
  process.exit(1);
}
console.log('[check-design-tokens] clean');
