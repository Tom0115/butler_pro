// ============================================================================
// theme-vars.css 生成器 CLI：
//   node client/scripts/generate-theme-vars.ts           生成（写入 + 源头落盘）
//   node client/scripts/generate-theme-vars.ts --check   只校验不落盘（挂 pnpm lint
//     的新鲜度守护：改了 tokens 忘了生成 = 红）
// node ≥ 24 原生 strip-types 直接跑（tokens 目录内 import 一律 .ts 后缀的原因）。
// dev 场景不用手跑——vite 插件（theme-vars-plugin.ts）在 tokens 变更时自动重生成。
// ============================================================================

import { readFileSync } from 'node:fs';
import { buildThemeVarsCss, writeThemeVars, OUTPUT_PATH } from './theme-vars-lib.ts';

if (process.argv.includes('--check')) {
  const current = readFileSync(OUTPUT_PATH, 'utf8');
  const expected = buildThemeVarsCss() + '\n';
  if (current !== expected) {
    console.error('[tokens] theme-vars.css 与 tokens 源不一致（改了 tokens 没重生成？跑 pnpm tokens:build）');
    process.exit(1);
  }
  console.log('[tokens] theme-vars.css fresh');
} else {
  writeThemeVars();
  console.log('[tokens] theme-vars.css written:', OUTPUT_PATH);
}
