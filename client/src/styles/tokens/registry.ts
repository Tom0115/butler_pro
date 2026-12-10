// ============================================================================
// 主题 token 注册表（2026-10-17 立；2026-12-11 改推导式）：--bp-* / --tbl-* /
// --font-sans 的 var 名、取值来源与工具类名由 semantic.ts 的键名按约定推导，本文件
// 只保留分类规则与不规整命名的例外。一处登记、两处生成（client/scripts/theme-vars-lib.ts）：
//   styles/theme-vars.css    :root 值集（CSS 侧与 naive 侧消费）
//   styles/theme-bridge.css  @theme inline 桥（工具类名 → var(--bp-*)）
// 推导约定：
//   颜色键    → --bp-<kebab>；util = --color-<kebab>（text* 去前缀取裸名、
//               bgCanvas 去 bg 前缀；-hover/-pressed/-suppl 不薄出）
//   圆角/阴影 → --bp-radius-<kebab> / --bp-shadow-<kebab>；util 同族
//   字号      → --bp-text-<suffix>；xxl→2xl、xxxl→3xl
// 新增常规 token 只改 semantic.ts；不规整命名（表格别名、字体栈、字号 2xl/3xl）进
// 下方例外表；无法归类的键进「未归类」组并由守护规则十报红（防静默漏发射）。
// 注：本文件会被 Tailwind 扫描器读取，正文禁写「类名形态的字面量」（如 shadow-xs 后
// 紧跟斜杠加类别），否则会凭空生成无意义工具类——需要并列说明时用「与」分隔。
// 三条铁律：
//   1. util 是 @theme 键名，去掉 --color- 前缀后即工具类后缀；文字色必须裸名
//      （--color-strong → text-strong；写 --color-text-strong 生成 text-text-strong
//      静默不存在——坑 57），守护规则十拦截。
//   2. util 缺省 = 该 var 只给 CSS/naive 消费，不薄出工具类；不硬造类名。
//   3. key = 值来源（'semantic.primary' 形式），守护规则十据此断言 tokens 导出
//      无遗漏；表格族取值引 var(--bp-*) 的，key 记原始来源。
// ============================================================================

import { fontFamily, fontSize, radius, semantic, shadow, table } from './semantic.ts';

export type ThemeVar = {
  name: string;
  value: string;
  key: string;
  util?: string;
};

export type ThemeVarGroup = {
  title: string;
  vars: ThemeVar[];
};

export const UNCLASSIFIED_GROUP_TITLE = '未归类（请在 registry.ts 补分类规则）';

const kebab = (key: string) => key.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`);

const colorGroupRules = [
  {
    title: '交互色链（-hover/-pressed/-suppl 供 naive 与 CSS 直消，不薄出工具类）',
    match: /^primary/,
  },
  {
    title: '错误与状态色（状态浅底与主色浅底同公式，见 semantic.ts）',
    match: /^(?:error|success|warning)/,
  },
  {
    title: '中性面（画布/卡面/弱底/悬停两档/暗面）',
    match: /^(?:bgCanvas|surface)/,
  },
  {
    title: '分隔线两档（结构分隔 / 内部细线）',
    match: /^line/,
  },
  {
    title: '文字色六档 + 反白（util 裸名——坑 57）',
    match: /^text/,
  },
];

const utilOf = (key: string) => {
  if (/(?:Hover|Pressed|Suppl)$/.test(key)) return undefined;
  const stripped = key.replace(/^text(?=[A-Z])/, '').replace(/^bg(?=[A-Z])/, '');
  const bare = stripped.charAt(0).toLowerCase() + stripped.slice(1);
  return `--color-${kebab(bare)}`;
};

const colorVar = (key: string, value: string): ThemeVar => ({
  name: `--bp-${kebab(key)}`,
  value,
  key: `semantic.${key}`,
  util: utilOf(key),
});

const colorGroups = colorGroupRules.map((rule) => ({ title: rule.title, vars: [] as ThemeVar[] }));
const unclassified: ThemeVarGroup = { title: UNCLASSIFIED_GROUP_TITLE, vars: [] };

for (const [key, value] of Object.entries(semantic)) {
  const index = colorGroupRules.findIndex((rule) => rule.match.test(key));
  const group = index === -1 ? unclassified : colorGroups[index];
  group.vars.push(colorVar(key, value));
}

const fontVars: ThemeVar[] = [
  { name: '--bp-font-sans', value: fontFamily, key: 'fontFamily' },
  { name: '--font-sans', value: fontFamily, key: 'fontFamily' },
];

const sizeSuffix: Record<string, string> = { xxl: '2xl', xxxl: '3xl' };

const fontSizeVars: ThemeVar[] = Object.entries(fontSize).map(([key, value]) => {
  const suffix = sizeSuffix[key] ?? key;
  return {
    name: `--bp-text-${suffix}`,
    value,
    key: `fontSize.${key}`,
    util: `--text-${suffix}`,
  };
});

const radiusVars: ThemeVar[] = Object.entries(radius).map(([key, value]) => ({
  name: `--bp-radius-${kebab(key)}`,
  value,
  key: `radius.${key}`,
  util: `--radius-${kebab(key)}`,
}));

const shadowVars: ThemeVar[] = Object.entries(shadow).map(([key, value]) => ({
  name: `--bp-shadow-${kebab(key)}`,
  value,
  key: `shadow.${key}`,
  util: `--shadow-${kebab(key)}`,
}));

const tableVars: ThemeVar[] = [
  { name: '--tbl-border', value: 'var(--bp-line)', key: 'semantic.line' },
  { name: '--tbl-border-weak', value: 'var(--bp-line-weak)', key: 'semantic.lineWeak' },
  { name: '--tbl-header-bg', value: 'var(--bp-surface-muted)', key: 'semantic.surfaceMuted' },
  { name: '--tbl-row-h', value: table.rowHeight, key: 'table.rowHeight' },
  { name: '--tbl-cell-pad-x', value: table.cellPadX, key: 'table.cellPadX' },
  { name: '--tbl-row-hover', value: 'var(--bp-surface-muted)', key: 'semantic.surfaceMuted' },
  { name: '--tbl-font-size', value: 'var(--bp-text-base)', key: 'fontSize.base' },
];

export const themeVarGroups: ThemeVarGroup[] = [
  ...colorGroups,
  {
    title: '字体栈（--bp-font-sans 给 var 消费；--font-sans 未分层落地压 @layer theme 默认栈）',
    vars: fontVars,
  },
  {
    title: '字号刻度（12/13/14/16/20/22/28，px 体系见 semantic.ts）',
    vars: fontSizeVars,
  },
  {
    title: '圆角刻度（xs 小方件 / md 控件 / lg 弹层 / xl 岛 + 岛内径派生档）',
    vars: radiusVars,
  },
  {
    title: '阴影刻度（xs/sm/md 与 naive boxShadow1/2/3 同源；overlay 弹层深投影）',
    vars: shadowVars,
  },
  {
    title: '表格族（仅 CSS 消费，ProTable --pt-* 别名；颜色类不重复，直引 --bp-*）',
    vars: tableVars,
  },
  ...(unclassified.vars.length ? [unclassified] : []),
];
