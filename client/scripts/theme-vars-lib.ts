// ============================================================================
// tokens → theme-vars.css 的构建库（2026-10-07 样式架构重立）：
// 旧 css-vars.ts 运行时注入退役，改为构建期生成静态 CSS（committed 生成物）——
// 值在 CSS 文件里可见可 diff、层叠走正统规则（未分层 @import 压过 @layer theme
// 默认值）、暗色模式届时是纯 CSS 块（.dark 值集）而非运行时重注入。
// 变量清单与旧注入逐项等价（P1 承诺零视觉变化）；声明在 :root 沿 DOM 树继承，
// teleport 到 body 的浮层同饮一源（坑 ㉛ 根治位保持）。
// 消费方：generate-theme-vars.ts（CLI，node 原生 strip-types）与
// theme-vars-plugin.ts（vite dev 联动）。
// ============================================================================

import { fileURLToPath } from 'node:url';
import { writeFileSync } from 'node:fs';
import { fontFamily, fontSize, radius, semantic, shadow, table } from '../src/styles/tokens/index.ts';

export const OUTPUT_PATH = fileURLToPath(new URL('../src/styles/theme-vars.css', import.meta.url));

function buildVarPairs(): Array<[string, string]> {
  return [
    // 交互色链
    ['--bp-primary', semantic.primary],
    ['--bp-primary-hover', semantic.primaryHover],
    ['--bp-primary-pressed', semantic.primaryPressed],
    ['--bp-primary-suppl', semantic.primarySuppl],
    ['--bp-primary-bg', semantic.primaryBg],
    // 错误/状态色（含状态浅底族：与主色浅底同公式）
    ['--bp-error', semantic.error],
    ['--bp-error-hover', semantic.errorHover],
    ['--bp-error-pressed', semantic.errorPressed],
    ['--bp-error-text', semantic.errorText],
    ['--bp-success', semantic.success],
    ['--bp-success-bg', semantic.successBg],
    ['--bp-warning', semantic.warning],
    ['--bp-warning-bg', semantic.warningBg],
    // 中性面与分隔线
    ['--bp-bg-canvas', semantic.bgCanvas],
    ['--bp-surface', semantic.surface],
    ['--bp-surface-muted', semantic.surfaceMuted],
    ['--bp-surface-shade', semantic.surfaceShade],
    ['--bp-surface-shade-strong', semantic.surfaceShadeStrong],
    ['--bp-surface-dark', semantic.surfaceDark],
    ['--bp-line', semantic.line],
    ['--bp-line-weak', semantic.lineWeak],
    // 文字六档
    ['--bp-text-strong', semantic.textStrong],
    ['--bp-text-body', semantic.textBody],
    ['--bp-text-sub', semantic.textSub],
    ['--bp-text-muted', semantic.textMuted],
    ['--bp-text-weak', semantic.textWeak],
    ['--bp-text-faint', semantic.textFaint],
    ['--bp-text-invert', semantic.textInvert],
    // 圆角与阴影刻度（圆角四档 + 派生）
    ['--bp-radius-xs', radius.xs],
    ['--bp-radius-md', radius.md],
    ['--bp-radius-lg', radius.lg],
    ['--bp-radius-xl', radius.xl],
    ['--bp-radius-inner-xl', radius.innerXl],
    ['--bp-shadow-xs', shadow.xs],
    ['--bp-shadow-sm', shadow.sm],
    ['--bp-shadow-md', shadow.md],
    ['--bp-shadow-overlay', shadow.overlay],
    // 字体与字号刻度（--bp-font-sans 必须发射：@theme inline 把 --font-sans 的引用
    // 内联成 var(--bp-font-sans)，preflight 的 --default-font-family 链最终落到这里）
    ['--bp-font-sans', fontFamily],
    ['--font-sans', fontFamily],
    ['--bp-text-xs', fontSize.xs],
    ['--bp-text-sm', fontSize.sm],
    ['--bp-text-base', fontSize.base],
    ['--bp-text-lg', fontSize.lg],
    ['--bp-text-xl', fontSize.xl],
    ['--bp-text-2xl', fontSize.xxl],
    ['--bp-text-3xl', fontSize.xxxl],
    // 表格族 token（名字沿用 --tbl-*，值改引 --bp-*/刻度常量）
    ['--tbl-border', 'var(--bp-line)'],
    ['--tbl-border-weak', 'var(--bp-line-weak)'],
    ['--tbl-header-bg', 'var(--bp-surface-muted)'],
    ['--tbl-row-h', table.rowHeight],
    ['--tbl-cell-pad-x', table.cellPadX],
    ['--tbl-row-hover', 'var(--bp-surface-muted)'],
    ['--tbl-font-size', 'var(--bp-text-base)'],
  ];
}

export function buildThemeVarsCss(): string {
  return [
    '/* ===========================================================================',
    '   本文件是生成物（GENERATED）——由 client/scripts/generate-theme-vars.ts 从',
    '   src/styles/tokens/ 产出，勿手改：改 tokens 后跑 pnpm tokens:build（dev 下',
    '   vite 插件已自动重生成，pre-commit 有新鲜度守护）。',
    '   为什么是静态文件而非运行时注入：值在 CSS 里可见可 diff；未分层声明压过',
    '   @layer theme 默认值；:root 沿 DOM 树继承，teleport 浮层同饮一源（坑 ㉛）。',
    '   暗色模式预留：届时在 .dark {} 块生成第二套值集 + naive darkTheme，架构不动。',
    '   =========================================================================== */',
    `:root{${buildVarPairs().map(([name, value]) => `${name}:${value}`).join(';')}}`,
    // naive 的 discrete API（toast）挂载 _styles/global 静态样式表给 body 写死默认栈
    // （v-sans…，不看 themeOverrides）——v-sans 系统不存在一直回退 system-ui，Inter
    // 从未真正落到正文。html body 高优先级压过它（同为无层级样式，特异性取胜且不怕重挂载）
    'html body{font-family:var(--font-sans);}',
  ].join('\n');
}

export function writeThemeVars(): void {
  writeFileSync(OUTPUT_PATH, buildThemeVarsCss() + '\n', 'utf8');
}
