import { fontFamily, fontSize, radius, semantic, shadow, table } from './tokens';

// :root CSS 变量注入（--bp-*/--tbl-*/--font-sans 一口井）。
// 为什么运行时注入而非静态 CSS：物理源在 tokens.ts（naive 侧需要 JS 值做色彩运算），
// CSS 文件无法 import TS——注入是唯一不做双写的桥。
// 作用域：注入为未分层样式，层叠上压过 @layer theme 的默认值；声明在 :root，
// 沿 DOM 树继承可达一切子树——teleport 到 body 的浮层也吃得到（坑 ㉛ 的根治位，
// 浮层组件不再需要自持镜像声明）。
// tokens.ts 变更后 Vite 走全页 reload（无 HMR 边界接受），重注无半旧半新态
function buildCssVarText(): string {
  const vars: Array<[string, string]> = [
    // 交互色链
    ['--bp-primary', semantic.primary],
    ['--bp-primary-hover', semantic.primaryHover],
    ['--bp-primary-pressed', semantic.primaryPressed],
    ['--bp-primary-suppl', semantic.primarySuppl],
    ['--bp-primary-bg', semantic.primaryBg],
    // 错误/状态色
    ['--bp-error', semantic.error],
    ['--bp-error-hover', semantic.errorHover],
    ['--bp-error-pressed', semantic.errorPressed],
    ['--bp-error-text', semantic.errorText],
    ['--bp-success', semantic.success],
    ['--bp-warning', semantic.warning],
    // 中性面与分隔线
    ['--bp-bg', semantic.bg],
    ['--bp-surface', semantic.surface],
    ['--bp-surface-muted', semantic.surfaceMuted],
    ['--bp-surface-shade', semantic.surfaceShade],
    ['--bp-line', semantic.line],
    ['--bp-line-weak', semantic.lineWeak],
    // 文字五档
    ['--bp-text-strong', semantic.textStrong],
    ['--bp-text-body', semantic.textBody],
    ['--bp-text-muted', semantic.textMuted],
    ['--bp-text-weak', semantic.textWeak],
    ['--bp-text-faint', semantic.textFaint],
    ['--bp-text-invert', semantic.textInvert],
    // 圆角与阴影刻度
    ['--bp-radius-sm', radius.sm],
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
  return [
    `:root{${vars.map(([name, value]) => `${name}:${value}`).join(';')}}`,
    // naive 的 discrete API（toast）挂载 _styles/global 静态样式表给 body 写死默认栈
    // （v-sans…，不看 themeOverrides）——v-sans 系统不存在一直回退 system-ui，Inter
    // 从未真正落到正文。html body 高优先级压过它（同为无层级样式，特异性取胜且不怕重挂载）
    'html body{font-family:var(--font-sans);}',
  ].join('\n');
}

// main.ts 在 mount 前同步调用一次；幂等（热启动/重复调用先移除旧标签）
export function installThemeVars() {
  const id = 'bp-theme-vars';
  document.getElementById(id)?.remove();
  const style = document.createElement('style');
  style.id = id;
  style.textContent = buildCssVarText();
  document.head.prepend(style);
}
