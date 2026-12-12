// ============================================================================
// vite 插件：tokens → theme-vars.css 的 dev 联动（替代旧 css-vars.ts 运行时注入
// 的"改 tokens 全页自动联动"体验）。启动生成一次；tokens 目录任何文件变更时
// 重生成——写入触发 Vite 对 theme-vars.css 的依赖失效，页面按需全页 reload。
// ============================================================================

import type { Plugin } from 'vite';
import { writeThemeVars } from './theme-vars-lib.ts';

const TOKENS_DIR = '/src/styles/tokens/';

export function butlerThemeVars(): Plugin {
  const isTokenFile = (id: string) => id.replaceAll('\\', '/').includes(TOKENS_DIR);
  return {
    name: 'butler-theme-vars',
    buildStart() {
      writeThemeVars();
    },
    watchChange(id) {
      if (isTokenFile(id)) writeThemeVars();
    },
  };
}
