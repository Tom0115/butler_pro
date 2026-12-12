import { fontFamily, fontSize, lineHeight, radius, semantic, shadow, table } from './semantic.ts';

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
    match: /^(?:error|success|warning|info)/,
  },
  {
    title: '图表色序（固定 8 色，色板子集；仅图表消费，不薄出工具类）',
    match: /^chart\d+$/,
  },
  {
    title: '焦点环（2px 主色 30% 浅环，仅组件库适配消费）',
    match: /^focusRing$/,
  },
  {
    title: '中性面（画布/卡面/弱底/悬停两档/暗面）',
    match: /^(?:bgCanvas|surface)/,
  },
  {
    title: '控件交互底色（下拉/菜单选项悬浮）',
    match: /^controlHoverBg$/,
  },
  {
    title: '遮罩（弹层背景，surfaceDark 45%）',
    match: /^mask$/,
  },
  {
    title: '控件边界（交互控件常态边框，比结构线深一档）',
    match: /^controlBorder$/,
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
  if (/^(?:focusRing|chart\d+)$/.test(key)) return undefined;
  if (/(?:Hover|Pressed|Suppl)$/.test(key)) return undefined;
  const stripped = key.replace(/^text(?=[A-Z])/, '').replace(/^bg(?=[A-Z])/, '');
  const bare = stripped.charAt(0).toLowerCase() + stripped.slice(1);
  return `--color-${kebab(bare)}`;
};

const varNameOf = (key: string) =>
  /^chart\d+$/.test(key) ? `--bp-chart-${key.slice(5)}` : `--bp-${kebab(key)}`;

const colorVar = (key: string, value: string): ThemeVar => ({
  name: varNameOf(key),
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

const lineHeightVars: ThemeVar[] = Object.entries(lineHeight).map(([key, value]) => {
  const suffix = sizeSuffix[key] ?? key;
  return {
    name: `--bp-text-${suffix}-lh`,
    value,
    key: `lineHeight.${key}`,
    util: `--text-${suffix}--line-height`,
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
  { name: '--tbl-row-h-compact', value: table.rowHeightCompact, key: 'table.rowHeightCompact' },
  { name: '--tbl-row-h-relaxed', value: table.rowHeightRelaxed, key: 'table.rowHeightRelaxed' },
  { name: '--tbl-header-h', value: table.headerHeight, key: 'table.headerHeight' },
  { name: '--tbl-cell-pad-x', value: table.cellPadX, key: 'table.cellPadX' },
  { name: '--tbl-cell-pad-x-compact', value: table.cellPadXCompact, key: 'table.cellPadXCompact' },
  { name: '--tbl-cell-pad-x-relaxed', value: table.cellPadXRelaxed, key: 'table.cellPadXRelaxed' },
  { name: '--tbl-row-hover', value: 'var(--bp-surface-muted)', key: 'semantic.surfaceMuted' },
  { name: '--tbl-font-size', value: table.fontSize, key: 'table.fontSize' },
  { name: '--tbl-line-height', value: table.lineHeight, key: 'table.lineHeight' },
];

export const themeVarGroups: ThemeVarGroup[] = [
  ...colorGroups,
  {
    title: '字体栈（--bp-font-sans 给 var 消费；--font-sans 未分层落地压 @layer theme 默认栈）',
    vars: fontVars,
  },
  {
    title: '字号刻度（12/13/14/16/20/28，px 体系见 semantic.ts；3xl 为 28 兼容别名）',
    vars: fontSizeVars,
  },
  {
    title: '行高刻度（16/20/22/24/28/36，与字号成对；3xl 为 36 兼容别名）',
    vars: lineHeightVars,
  },
  {
    title: '圆角刻度（xs 标签 / md 控件 / lg 卡片·弹层 / xl 大容器 + 岛内径派生档）',
    vars: radiusVars,
  },
  {
    title: '阴影刻度（xs/sm/md 与 naive boxShadow1/2/3 同源；overlay 弹层深投影）',
    vars: shadowVars,
  },
  {
    title: '表格族（仅 CSS 消费，ProTable --pt-* 别名；三档密度与表头/行高；颜色类不重复，直引 --bp-*）',
    vars: tableVars,
  },
  ...(unclassified.vars.length ? [unclassified] : []),
];
