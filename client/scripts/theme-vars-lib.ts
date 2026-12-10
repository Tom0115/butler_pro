// ============================================================================
// tokens → 生成物（2026-10-07 样式架构重立；2026-10-17 登记表化；2026-12-11 推导式）：
// 值源取 src/styles/tokens/registry.ts 的推导结果（分类规则 + 例外表），本文件只负责渲染两个产物：
//   styles/theme-vars.css    :root 值集——未分层声明压过 @layer theme 默认值；
//                            :root 沿 DOM 树继承，teleport 浮层同饮一源（坑 ㉛）
//   styles/theme-bridge.css  @theme inline 桥——工具类编译为 var(--bp-*) 引用而
//                            非内联值，透明度修饰走 color-mix
// 为什么是静态文件而非运行时注入：值在 CSS 里可见可 diff——故每 var 单行输出，
// 勿退回单行压缩（文件头的"可 diff"承诺靠排版兑现）。暗色模式届时是 .dark {} 值集
// + naive darkTheme，架构不动。
// 消费方：generate-theme-vars.ts（CLI，node 原生 strip-types）与
// theme-vars-plugin.ts（vite dev 联动）。
// 排版耦合提醒：守护脚本 check-design-tokens.mjs 规则五从 theme-vars.css 解析已声明
// 变量清单，其解析器与下面 :root 块的排版格式绑定——改格式必须同步改解析器。
// ============================================================================

import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { themeVarGroups, type ThemeVar } from '../src/styles/tokens/registry.ts';

export const OUTPUT_PATH = fileURLToPath(new URL('../src/styles/theme-vars.css', import.meta.url));
export const BRIDGE_OUTPUT_PATH = fileURLToPath(
  new URL('../src/styles/theme-bridge.css', import.meta.url),
);

const VARS_HEADER = [
  '/* ===========================================================================',
  '   本文件是生成物（GENERATED）——值源 src/styles/tokens/registry.ts，渲染器',
  '   client/scripts/theme-vars-lib.ts。勿手改：改 token 后跑 pnpm tokens:build',
  '   （dev 下 vite 插件已自动重生成，pre-commit 有新鲜度守护）。',
  '   每 var 单行输出是为了 git diff 可读（改一个色只动一行）；压缩回单行会同时',
  '   打断守护脚本规则五的变量清单解析。',
  '   暗色模式预留：届时在此追加 .dark {} 值集 + naive darkTheme，架构不动。',
  '   =========================================================================== */',
].join('\n');

const BRIDGE_HEADER = [
  '/* ===========================================================================',
  '   本文件是生成物（GENERATED）——值源 src/styles/tokens/registry.ts，渲染器',
  '   client/scripts/theme-vars-lib.ts。勿手改：改 token 后跑 pnpm tokens:build。',
  '   @theme inline：工具类编译为 var(--bp-*) 引用而非内联值（bg-primary、',
  '   text-error、bg-primary/15 的 color-mix 修饰都靠它运行时解析）。',
  '   工具类名 = 键名去掉 --color- 前缀（坑 57：文字色键必须裸名，写 --color-text-',
  '   strong 只会生成不存在的 text-text-strong）。',
  '   =========================================================================== */',
].join('\n');

// 按注册表分组渲染块（每组一个标题注释 + 若干行），全空组不输出——桥里表格族/字体族
// 这类"仅 CSS 消费"的组会自然消失
function renderGroups(render: (v: ThemeVar) => string | null): string {
  return themeVarGroups
    .map((g) => ({
      title: g.title,
      lines: g.vars.map(render).filter((l): l is string => l !== null),
    }))
    .filter((g) => g.lines.length > 0)
    .map((g) => [`  /* ${g.title} */`, ...g.lines].join('\n'))
    .join('\n\n');
}

/** theme-vars.css：:root 值集（每个 var 一行，按注册表分组） */
export function buildThemeVarsCss(): string {
  return [
    VARS_HEADER,
    '',
    [':root {', renderGroups((v) => `  ${v.name}: ${v.value};`), '}'].join('\n'),
    '',
    '/* naive 的 discrete API（toast）挂载 _styles/global 静态样式表给 body 写死默认栈',
    '   （v-sans…，不看 themeOverrides）——v-sans 系统不存在一直回退 system-ui，',
    '   Inter 从未真正落到正文。html body 同为无层级样式，特异性取胜压过它，且',
    '   不怕样式表重挂载。 */',
    'html body {',
    '  font-family: var(--font-sans);',
    '}',
  ].join('\n');
}

/** theme-bridge.css：@theme inline 桥（只有薄出工具类的项，util 缺省者不出现） */
export function buildThemeBridgeCss(): string {
  return [
    BRIDGE_HEADER,
    '',
    [
      '@theme inline {',
      renderGroups((v) => (v.util ? `  ${v.util}: var(${v.name});` : null)),
      '}',
    ].join('\n'),
  ].join('\n');
}

export function writeThemeVars(): void {
  writeFileSync(OUTPUT_PATH, buildThemeVarsCss() + '\n', 'utf8');
  writeFileSync(BRIDGE_OUTPUT_PATH, buildThemeBridgeCss() + '\n', 'utf8');
}
