// 设计 token 守护（挂 pnpm lint，防回潮闸；2026-10-07 架构重立后升 v2）
// 规则一：client/src 禁散写颜色 hex 与 black-alpha 阶——颜色唯一物理源是 styles/tokens/
// 规则二：client/src 禁 black 透明度阶工具类（text-black/45 等，应使用语义 token）
// 规则三：.vue <style> 与 .css 禁「星号紧跟斜杠」的注释毒序列（提前闭合 CSS 注释、
//          毒化后续整条规则——坑 53，e2e 空态用例曾靠它抓获）
// 规则四：生成物新鲜度——styles/theme-vars.css 必须与 styles/tokens/ 派生结果一致
//          （改 tokens 忘了 pnpm tokens:build = 红；dev 下 vite 插件会自动再生成）
// 规则五：var 名白名单——src 引用的 var(--bp-…) 与 var(--tbl-…) 必须在
//          theme-vars.css 声明清单内（拼写错 = 静默失效、错色/错刻度难查）
// 规则六：禁色板类与 white/black 亮色类——中性/状态一律语义类（bg-surface、
//          text-body、border-line…）；色板是 tokens/ 的内部件，模板直写 = 绕过
//          语义层，换肤/暗色时会全站漏改（2026-10-07 语义收口，142 处 zinc 裸类清退）
// 规则七：间距节奏值禁任意值写法——--spacing: 4px 基准下刻度类（p-4=16px、py-0.5=2px）
//          即精确 px 且可读；节奏值（2/4/6/8/10/12/16/20/24/32）必须写刻度类，
//          任意值只留给结构常量（侧栏 100、头 64 等）（2026-10-07 P3 刻度对齐）
// 规则八：CSS border-radius 禁字面量——圆角四档是封闭清单（xs4/md6/lg10/xl14），
//          组件 CSS 一律 var(--bp-radius-*)；50% 圆形与 0 豁免（2026-10-07 圆角审计
//          抓到 6 处孤儿字面量：3px 不在任何档、4/6px 纯靠巧合等值）
// 规则九：阴影字面量禁写——影四档封闭（xs/sm/md 微影三级 + overlay 弹层深投影），
//          模板只写 shadow-* 语义类（任意值括号只许 var 消费），CSS box-shadow 一律
//          var(--bp-shadow-*)；inset 结构性绘制（选中环/固定列渐隐缘——几何私有，
//          不属影档语义）与 none 豁免（2026-10-12 收编悬浮卡硬编码与拖拽克隆 0.16）
// 规则十：tokens 推导完备性（2026-10-17 立；2026-12-11 改推导式）——registry.ts 的
//          分类规则 + 例外表从 semantic.ts 推导 --bp-*/--tbl-*（2026-10-12 影族漏映射
//          事故：语义键存在、工具类静默缺失）。断言 tokens 各模块导出全部有 key 引用、
//          key 可反向解析、var 名与工具类名不重复、无未归类键、推导非空、文字色键禁
//          --color-text-* 前缀（坑 57）。注：styles/ 在下方模式规则里整体豁免（色值是
//          合法内容），本规则显式读它，不受豁免影响。
// 白名单：styles/ 目录（token 源头）；打印体系（物理墨/宋体有独立色彩规则，文档明确豁免）
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = join(import.meta.dirname, '..');
const SRC = join(ROOT, 'client', 'src');
const WHITELIST = [
  join(SRC, 'styles'), // token 唯一物理源与入口
  join(SRC, 'components', 'ui', 'print-paper-css.ts'), // 打印体系（物理墨规则独立）
  join(SRC, 'utils', 'print'),
  join(SRC, 'pages', 'sale', 'Print.vue'),
  join(SRC, 'pages', 'sale', 'PrintReturn.vue'),
  join(SRC, 'pages', 'inventory', 'StocktakePrint.vue'),
  join(SRC, 'pages', 'fund', 'Statement.vue'), // 客户对账单工作台/票样（2026-10-15，同打印体系豁免）
  join(SRC, 'pages', 'fund', 'StatementPrint.vue'),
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

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(vue|ts|css)$/.test(name)) out.push(full);
  }
  return out;
}

const violations = [];

// 规则四：生成物新鲜度（先跑——生成器失败时后续白名单校验无意义）
const fresh = spawnSync(process.execPath, ['client/scripts/generate-theme-vars.ts', '--check'], {
  cwd: ROOT,
  encoding: 'utf8',
});
if (fresh.status !== 0) {
  violations.push(String(fresh.stderr || fresh.stdout || '生成器运行失败').trim());
}

// 规则五的数据：从 theme-vars.css 的 :root 块提取已声明变量名。解析器与生成物排版
// 绑定（块首 `:root {`、每 var 单行）——改生成器格式必须同步改这里，否则清单为空
// 会让规则五对每处 var() 引用全量假阳性（2026-10-17 生成物转多行时踩过）。
const themeVarsCss = readFileSync(join(SRC, 'styles', 'theme-vars.css'), 'utf8');
const rootBlock = /:root\s*\{([\s\S]*?)\n\}/.exec(themeVarsCss)?.[1];
if (!rootBlock) {
  violations.push('theme-vars.css 解析不到 :root 块（生成物排版变了？同步改本脚本规则五解析器）');
}
const declaredVars = new Set(
  [...(rootBlock ?? '').matchAll(/(--[a-z][a-z0-9-]*)\s*:/g)].map((m) => m[1]),
);

// 规则十的数据：注册表 + tokens 导出（node 原生 strip-types，与生成器同一加载方式）
const registryMod = await import(
  pathToFileURL(join(SRC, 'styles', 'tokens', 'registry.ts')).href
);
const tokensMod = await import(pathToFileURL(join(SRC, 'styles', 'tokens', 'semantic.ts')).href);
// tagDisabled 是 NTag props 用的组件常量，不进 var 体系（semantic.ts 内注释已声明）
const REGISTRY_EXCLUDED = new Set(['tagDisabled']);

const registeredKeys = new Set();
const seenVarNames = new Map();
const seenUtils = new Map();
for (const group of registryMod.themeVarGroups) {
  for (const v of group.vars) {
    registeredKeys.add(v.key);
    if (seenVarNames.has(v.name)) {
      violations.push(`registry.ts 变量名重复：${v.name}（组「${group.title}」）`);
    }
    seenVarNames.set(v.name, true);
    if (v.util) {
      if (seenUtils.has(v.util)) {
        violations.push(`registry.ts 工具类名重复：${v.util}（组「${group.title}」）`);
      }
      seenUtils.set(v.util, true);
      if (v.util.startsWith('--color-text-')) {
        violations.push(
          `registry.ts ${v.name} 的工具类键 ${v.util} 会让类名变成 text-${v.util.slice(8)}（坑 57：文字色键必须裸名）`,
        );
      }
    }
  }
}
// 未归类键：推导规则覆盖不到的类型（新增语义族忘了补 match）——不能静默发射
for (const group of registryMod.themeVarGroups) {
  if (group.title !== registryMod.UNCLASSIFIED_GROUP_TITLE) continue;
  for (const v of group.vars) {
    violations.push(`tokens/semantic.ts 的 ${v.key} 无法归类进 registry.ts（补分类 match 或例外表）`);
  }
}
// 防假绿：推导为空（导入失效/规则被清空）时下面的正向断言会空跑
if (!registryMod.themeVarGroups.some((g) => g.vars.length > 0)) {
  violations.push('registry.ts 推导结果为空（分类规则或 semantic.ts 导入失效）');
}
// 正向：tokens 每个导出都要有推导出的 var（漏推导 = 语义键加了却静默不发射）
for (const [name, value] of Object.entries(tokensMod)) {
  if (REGISTRY_EXCLUDED.has(name)) continue;
  if (value !== null && typeof value === 'object') {
    for (const sub of Object.keys(value)) {
      if (!registeredKeys.has(`${name}.${sub}`)) {
        violations.push(`tokens/semantic.ts 的 ${name}.${sub} 未推导出 var（registry.ts 分类规则/例外表漏了）`);
      }
    }
  } else if (!registeredKeys.has(name)) {
    violations.push(`tokens/semantic.ts 的 ${name} 未推导出 var（registry.ts 分类规则/例外表漏了）`);
  }
}
// 反向：每个 key 都要能解析（防手写 key 打错）
for (const key of registeredKeys) {
  const [head, tail] = key.split('.');
  const resolved = tail === undefined ? tokensMod[head] : tokensMod[head]?.[tail];
  if (resolved === undefined) {
    violations.push(`registry.ts 的 key「${key}」在 tokens 里解析不到（拼写错？值会静默变 undefined）`);
  }
}
// src 引用的 var(--bp-…/--tbl-…) 名（--pt-* 是 ProTable 组件内部命名空间，不在辖内）
const VAR_REF_RE = /var\(\s*(--(?:bp|tbl)-[a-z0-9-]+)/g;

// 规则十一（2026-10-22）：金额/数量的算术必须走 utils/money（Decimal），
// 禁 `Number(x).toFixed(2)` 式浮点取整与 `Math.round(n * 100) / 100` 式手写 half-up。
// 起因：进货开单预览写 `(toNum(qty)*toNum(price)).toFixed(2)`，3 × 33.335 得 100.00
// 而服务端 lineAmount 得 100.01——落库是对的，但**预览与单据不一致**。
// 豁免：utils/money.ts 自身（它就是实现）、*.test.ts、路由参数解析等非金额场景（靠"金额形态"白名单
// 收紧：只查 .toFixed(2) 与 Math.round(*100)/100 这两种明确的金额取整写法）。
const MONEY_ROUND_RE = /(?:Number|toNum|Number\.parseFloat)\s*\([^;]*?\)\s*\.\s*toFixed\(\s*2\s*\)|Math\.round\([^;]*?\*\s*100\s*\)\s*\/\s*100/;
// 规则十一之二（2026-10-22 补）：`reduce((acc,x) => acc + Number(x.qty))` 式浮点累加。
// 这类写法不出现 toFixed，但同样把 0.1+0.2 的尾差带进合计（本仓库实际踩过：
// OrderItemsPane/ReturnItemsPane 的数量合计、purchase 行金额合计）。识别特征 =
// reduce 回调体内出现 `+`/`-` 运算符且同一语句内出现 Number(/toNum(。
// 不误伤 `acc.plus(dec(v))`（Decimal 累加，无 +/- 运算符）。局限：跨语句不查（`[^;]`），
// 这是刻意的——宁可少报，也不要为一条只读展示误拦正常代码。
const MONEY_ACCUM_RE = /reduce\(\s*\([^)]*\)\s*=>\s*[^;]*?[-+][^;]*?(?:Number|toNum|Number\.parseFloat)\s*\(/;
const MONEY_GUARD_EXEMPT = [
  join(SRC, 'utils', 'money.ts'),
  join(SRC, 'pages', 'dev', 'ProTableDemo.vue'), // 组件演示页，非业务金额
];

for (const file of walk(SRC)) {
  if (WHITELIST.some((w) => file === w || file.startsWith(w + '\\') || file.startsWith(w + '/'))) continue;
  const text = readFileSync(file, 'utf8');
  const rel = relative(ROOT, file);
  const moneyExempt = MONEY_GUARD_EXEMPT.some((w) => file === w) || file.endsWith('.test.ts');
  text.split(/\r?\n/).forEach((line, i) => {
    if (HEX_RE.test(line)) violations.push(`${rel}:${i + 1} 散写颜色 hex（颜色唯一源 = styles/tokens/）: ${line.trim().slice(0, 90)}`);
    if (BLACK_ALPHA_RE.test(line)) violations.push(`${rel}:${i + 1} black 透明度阶（应使用语义 token）: ${line.trim().slice(0, 90)}`);
    const pal = line.match(PALETTE_CLASS_RE);
    if (pal) violations.push(`${rel}:${i + 1} 色板类 ${pal[0]}（中性/状态一律语义类，色板是 tokens/ 内部件）: ${line.trim().slice(0, 90)}`);
    const wb = line.match(WB_CLASS_RE);
    if (wb) violations.push(`${rel}:${i + 1} 亮色类 ${wb[0]}（bg-white→bg-surface、text-white→text-invert）: ${line.trim().slice(0, 90)}`);
    const spa = line.match(SPACING_ARBITRARY_RE);
    if (spa) violations.push(`${rel}:${i + 1} 间距节奏值任意值 ${spa[0]}（--spacing:4px 下写刻度类，如 p-[16px]→p-4；任意值只留结构常量）: ${line.trim().slice(0, 90)}`);
    const rad = line.match(RADIUS_LITERAL_RE);
    if (rad && !line.includes('var(')) violations.push(`${rel}:${i + 1} 圆角字面量（圆角四档封闭清单，组件 CSS 一律 var(--bp-radius-*)；50% 圆形豁免）: ${line.trim().slice(0, 90)}`);
    const shArb = line.match(SHADOW_ARBITRARY_RE);
    if (shArb) violations.push(`${rel}:${i + 1} 阴影任意值字面量 ${shArb[0]}（影四档封闭，写 shadow-xs/sm/md/overlay 语义类；任意值括号只许 var 消费）: ${line.trim().slice(0, 90)}`);
    const shLit = line.match(SHADOW_LITERAL_RE);
    if (shLit) violations.push(`${rel}:${i + 1} 阴影字面量（影四档封闭，CSS 一律 var(--bp-shadow-*)；inset 结构性绘制豁免）: ${line.trim().slice(0, 90)}`);
    for (const m of line.matchAll(VAR_REF_RE)) {
      if (!declaredVars.has(m[1])) {
        violations.push(`${rel}:${i + 1} 未声明的语义变量 var(${m[1]})（不在 theme-vars.css 清单内，拼写错会静默失效）`);
      }
    }
    // 规则十一：金额取整必须走 utils/money（Decimal half-up）
    if (!moneyExempt && !line.trimStart().startsWith('//') && MONEY_ROUND_RE.test(line)) {
      violations.push(
        `${rel}:${i + 1} 金额/数量用浮点取整（应走 utils/money 的 moneyText/lineAmountText/sumText：Decimal half-up，与内核同口径）: ${line.trim().slice(0, 90)}`,
      );
    }
    // 规则十一之二：浮点累加
    if (!moneyExempt && !line.trimStart().startsWith('//') && MONEY_ACCUM_RE.test(line)) {
      violations.push(
        `${rel}:${i + 1} 金额/数量用浮点累加（应走 utils/money 的 sumText：Decimal 连加，尾差不进合计）: ${line.trim().slice(0, 90)}`,
      );
    }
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
