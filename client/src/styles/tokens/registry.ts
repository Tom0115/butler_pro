// ============================================================================
// 主题 token 注册表（2026-10-17 立）：--bp-* / --tbl-* / --font-sans 的唯一登记处
// ——var 名、取值、值来源（key）、以及是否薄出 Tailwind 工具类（util）。一处登记、
// 两处生成（client/scripts/theme-vars-lib.ts）：
//   styles/theme-vars.css    :root 值集（CSS 侧与 naive 侧消费）
//   styles/theme-bridge.css  @theme inline 桥（工具类名 → var(--bp-*)）
// 为什么集中：登记分散会造成「漏登记」静默失效——2026-10-12 影族漏映射使模板里的
// 微影两类静默回落 Tailwind 默认值（同名不同值，与文档声明脱节）。
// 集中后由守护规则十做双向完备断言（tokens 导出漏登记 = lint 红）。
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
  /** CSS 变量名（--bp-* / --tbl-* / --font-sans） */
  name: string;
  value: string;
  /** 值来源登记：<tokens 模块名>.<导出键名>，守护规则十比对用 */
  key: string;
  /** @theme 键名；缺省 = 不薄出工具类（纯 CSS / naive 消费） */
  util?: string;
};

export type ThemeVarGroup = {
  title: string;
  vars: ThemeVar[];
};

export const themeVarGroups: ThemeVarGroup[] = [
  {
    title: '交互色链（-hover/-pressed/-suppl 供 naive 与 CSS 直消，不薄出工具类）',
    vars: [
      { name: '--bp-primary', value: semantic.primary, key: 'semantic.primary', util: '--color-primary' },
      { name: '--bp-primary-hover', value: semantic.primaryHover, key: 'semantic.primaryHover' },
      { name: '--bp-primary-pressed', value: semantic.primaryPressed, key: 'semantic.primaryPressed' },
      { name: '--bp-primary-suppl', value: semantic.primarySuppl, key: 'semantic.primarySuppl' },
      { name: '--bp-primary-bg', value: semantic.primaryBg, key: 'semantic.primaryBg', util: '--color-primary-bg' },
    ],
  },
  {
    title: '错误与状态色（状态浅底与主色浅底同公式，见 semantic.ts）',
    vars: [
      { name: '--bp-error', value: semantic.error, key: 'semantic.error', util: '--color-error' },
      { name: '--bp-error-hover', value: semantic.errorHover, key: 'semantic.errorHover' },
      { name: '--bp-error-pressed', value: semantic.errorPressed, key: 'semantic.errorPressed' },
      { name: '--bp-error-text', value: semantic.errorText, key: 'semantic.errorText', util: '--color-error-text' },
      { name: '--bp-success', value: semantic.success, key: 'semantic.success', util: '--color-success' },
      { name: '--bp-success-bg', value: semantic.successBg, key: 'semantic.successBg', util: '--color-success-bg' },
      { name: '--bp-warning', value: semantic.warning, key: 'semantic.warning', util: '--color-warning' },
      { name: '--bp-warning-bg', value: semantic.warningBg, key: 'semantic.warningBg', util: '--color-warning-bg' },
    ],
  },
  {
    title: '中性面（画布/卡面/弱底/悬停两档/暗面）',
    vars: [
      { name: '--bp-bg-canvas', value: semantic.bgCanvas, key: 'semantic.bgCanvas', util: '--color-canvas' },
      { name: '--bp-surface', value: semantic.surface, key: 'semantic.surface', util: '--color-surface' },
      { name: '--bp-surface-muted', value: semantic.surfaceMuted, key: 'semantic.surfaceMuted', util: '--color-surface-muted' },
      { name: '--bp-surface-shade', value: semantic.surfaceShade, key: 'semantic.surfaceShade', util: '--color-surface-shade' },
      { name: '--bp-surface-shade-strong', value: semantic.surfaceShadeStrong, key: 'semantic.surfaceShadeStrong', util: '--color-surface-shade-strong' },
      { name: '--bp-surface-dark', value: semantic.surfaceDark, key: 'semantic.surfaceDark', util: '--color-surface-dark' },
    ],
  },
  {
    title: '分隔线两档（结构分隔 / 内部细线）',
    vars: [
      { name: '--bp-line', value: semantic.line, key: 'semantic.line', util: '--color-line' },
      { name: '--bp-line-weak', value: semantic.lineWeak, key: 'semantic.lineWeak', util: '--color-line-weak' },
    ],
  },
  {
    title: '文字色六档 + 反白（util 裸名——坑 57）',
    vars: [
      { name: '--bp-text-strong', value: semantic.textStrong, key: 'semantic.textStrong', util: '--color-strong' },
      { name: '--bp-text-body', value: semantic.textBody, key: 'semantic.textBody', util: '--color-body' },
      { name: '--bp-text-sub', value: semantic.textSub, key: 'semantic.textSub', util: '--color-sub' },
      { name: '--bp-text-muted', value: semantic.textMuted, key: 'semantic.textMuted', util: '--color-muted' },
      { name: '--bp-text-weak', value: semantic.textWeak, key: 'semantic.textWeak', util: '--color-weak' },
      { name: '--bp-text-faint', value: semantic.textFaint, key: 'semantic.textFaint', util: '--color-faint' },
      { name: '--bp-text-invert', value: semantic.textInvert, key: 'semantic.textInvert', util: '--color-invert' },
    ],
  },
  {
    title: '字体栈（--bp-font-sans 给 var 消费；--font-sans 未分层落地压 @layer theme 默认栈）',
    vars: [
      { name: '--bp-font-sans', value: fontFamily, key: 'fontFamily' },
      { name: '--font-sans', value: fontFamily, key: 'fontFamily' },
    ],
  },
  {
    title: '字号刻度（12/13/14/16/20/22/28，px 体系见 semantic.ts）',
    vars: [
      { name: '--bp-text-xs', value: fontSize.xs, key: 'fontSize.xs', util: '--text-xs' },
      { name: '--bp-text-sm', value: fontSize.sm, key: 'fontSize.sm', util: '--text-sm' },
      { name: '--bp-text-base', value: fontSize.base, key: 'fontSize.base', util: '--text-base' },
      { name: '--bp-text-lg', value: fontSize.lg, key: 'fontSize.lg', util: '--text-lg' },
      { name: '--bp-text-xl', value: fontSize.xl, key: 'fontSize.xl', util: '--text-xl' },
      { name: '--bp-text-2xl', value: fontSize.xxl, key: 'fontSize.xxl', util: '--text-2xl' },
      { name: '--bp-text-3xl', value: fontSize.xxxl, key: 'fontSize.xxxl', util: '--text-3xl' },
    ],
  },
  {
    title: '圆角刻度（xs 小方件 / md 控件 / lg 弹层 / xl 岛 + 岛内径派生档）',
    vars: [
      { name: '--bp-radius-xs', value: radius.xs, key: 'radius.xs', util: '--radius-xs' },
      { name: '--bp-radius-md', value: radius.md, key: 'radius.md', util: '--radius-md' },
      { name: '--bp-radius-lg', value: radius.lg, key: 'radius.lg', util: '--radius-lg' },
      { name: '--bp-radius-xl', value: radius.xl, key: 'radius.xl', util: '--radius-xl' },
      { name: '--bp-radius-inner-xl', value: radius.innerXl, key: 'radius.innerXl', util: '--radius-inner-xl' },
    ],
  },
  {
    title: '阴影刻度（xs/sm/md 与 naive boxShadow1/2/3 同源；overlay 弹层深投影）',
    vars: [
      { name: '--bp-shadow-xs', value: shadow.xs, key: 'shadow.xs', util: '--shadow-xs' },
      { name: '--bp-shadow-sm', value: shadow.sm, key: 'shadow.sm', util: '--shadow-sm' },
      { name: '--bp-shadow-md', value: shadow.md, key: 'shadow.md', util: '--shadow-md' },
      { name: '--bp-shadow-overlay', value: shadow.overlay, key: 'shadow.overlay', util: '--shadow-overlay' },
    ],
  },
  {
    title: '表格族（仅 CSS 消费，ProTable --pt-* 别名；颜色类不重复，直引 --bp-*）',
    vars: [
      { name: '--tbl-border', value: 'var(--bp-line)', key: 'semantic.line' },
      { name: '--tbl-border-weak', value: 'var(--bp-line-weak)', key: 'semantic.lineWeak' },
      { name: '--tbl-header-bg', value: 'var(--bp-surface-muted)', key: 'semantic.surfaceMuted' },
      { name: '--tbl-row-h', value: table.rowHeight, key: 'table.rowHeight' },
      { name: '--tbl-cell-pad-x', value: table.cellPadX, key: 'table.cellPadX' },
      { name: '--tbl-row-hover', value: 'var(--bp-surface-muted)', key: 'semantic.surfaceMuted' },
      { name: '--tbl-font-size', value: 'var(--bp-text-base)', key: 'fontSize.base' },
    ],
  },
];
