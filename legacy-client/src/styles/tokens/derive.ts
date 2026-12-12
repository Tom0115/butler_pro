// color 与白按 pct:100-pct 混合（pct = color 的占比，10 即 10% 主色 90% 白）
export function withWhite(color: string, pct: number): string {
  return `color-mix(in srgb, ${color} ${pct}%, #fff)`;
}

// color 与透明按 pct 混合（半透明底，等价 tailwind 的 /pct 修饰符语义；灰阶无色相，
// srgb 与 oklab 混合结果一致）——图标钮悬停底等"罩一层浅灰"场景
export function withAlpha(color: string, pct: number): string {
  return `color-mix(in srgb, ${color} ${pct}%, transparent)`;
}
