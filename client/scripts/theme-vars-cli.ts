import { renderThemeFiles } from './theme-vars-lib.ts';

const check = process.argv.includes('--check');
const changed = await renderThemeFiles({ check });
if (check) {
  if (changed.length) {
    console.error(`[tokens] 生成物与再生成结果不一致（手改了生成物或忘跑 tokens:build）：\n${changed.map((f) => `  - ${f}`).join('\n')}`);
    process.exit(1);
  }
  console.log('[tokens] fresh（palette.gen.ts / theme-vars.css / theme-bridge.css 与参数源一致）');
} else {
  console.log(changed.length ? `[tokens] rendered:\n${changed.map((f) => `  - ${f}`).join('\n')}` : '[tokens] rendered: 无变更');
}
