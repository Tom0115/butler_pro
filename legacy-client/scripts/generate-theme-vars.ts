// ============================================================================
// 主题生成物 CLI（theme-vars.css + theme-bridge.css，值源 tokens/registry.ts）：
//   node client/scripts/generate-theme-vars.ts           生成（写入）
//   node client/scripts/generate-theme-vars.ts --check   只校验不落盘（挂 pnpm lint
//     的新鲜度守护：改了 tokens 忘了生成 = 红）
// node ≥ 24 原生 strip-types 直接跑（tokens 目录内 import 一律 .ts 后缀的原因）。
// dev 场景不用手跑——vite 插件（theme-vars-plugin.ts）在 tokens 变更时自动重生成。
// ============================================================================

import { readFileSync } from 'node:fs';
import {
  BRIDGE_OUTPUT_PATH,
  buildThemeBridgeCss,
  buildThemeVarsCss,
  OUTPUT_PATH,
  writeThemeVars,
} from './theme-vars-lib.ts';

const TARGETS = [
  { label: 'theme-vars.css', path: OUTPUT_PATH, build: buildThemeVarsCss },
  { label: 'theme-bridge.css', path: BRIDGE_OUTPUT_PATH, build: buildThemeBridgeCss },
];

// 行尾归一：生成物是 LF，但 Windows 工作区（core.autocrlf=true）会检出为 CRLF，
// 逐字节比较便假报"不一致"（坑⑤）。只归一 EOL，内容差异照旧拦。
const normalizeEol = (css: string) => css.replace(/\r\n/g, '\n');

if (process.argv.includes('--check')) {
  let stale = false;
  for (const t of TARGETS) {
    if (normalizeEol(readFileSync(t.path, 'utf8')) !== normalizeEol(t.build() + '\n')) {
      console.error(
        `[tokens] ${t.label} 与 tokens 源不一致（改了 tokens 没重生成？跑 pnpm tokens:build）`,
      );
      stale = true;
    }
  }
  if (stale) process.exit(1);
  console.log('[tokens] theme-vars.css / theme-bridge.css fresh');
} else {
  writeThemeVars();
  for (const t of TARGETS) console.log('[tokens] written:', t.path);
}
