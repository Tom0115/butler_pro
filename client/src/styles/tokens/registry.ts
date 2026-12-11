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
