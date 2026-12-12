// ============================================================================
// tokens 汇出口（'@/styles/tokens' 的解析目标，2026-10-07 分层重立）：
// palette(L0 原始色阶) → seed(L1 种子) → derive(派生公式) → semantic(L2 语义)。
// 消费端：naive-theme.ts（themeOverrides）与 scripts/theme-vars-lib.ts
// （构建期生成 styles/theme-vars.css）。
// 本目录文件间 import 一律带 .ts 后缀——生成器跑在 node 原生 strip-types
// 下（node 无 bundler 的无扩展名解析）；tsconfig 已开 allowImportingTsExtensions。
// ============================================================================

export { palette } from './palette.ts';
export { seed } from './seed.ts';
export { withWhite } from './derive.ts';
export {
  semantic,
  tagDisabled,
  radius,
  shadow,
  fontSize,
  lineHeight,
  table,
  fontFamily,
} from './semantic.ts';
