// ============================================================================
// 派生公式：semantic 层可派生项的唯一产生方式。全站"浅底"只有一个公式——
// 主色/状态色按比例混白（CSS color-mix）：派生色色相严格随源色，不取色阶
// 浅档（Tailwind 色阶跨档有色相漂移，2026-10-05 用户指认 blue-50 偏青后定稿）。
// 暗色模式届时在此补 withBlack 系（浅底规则翻转为混深底）。
// ============================================================================

// color 与白按 pct:100-pct 混合（pct = color 的占比，10 即 10% 主色 90% 白）
export function withWhite(color: string, pct: number): string {
  return `color-mix(in srgb, ${color} ${pct}%, #fff)`;
}

// color 与透明按 pct 混合（半透明底，等价 tailwind 的 /pct 修饰符语义；灰阶无色相，
// srgb 与 oklab 混合结果一致）——图标钮悬停底等"罩一层浅灰"场景
export function withAlpha(color: string, pct: number): string {
  return `color-mix(in srgb, ${color} ${pct}%, transparent)`;
}
