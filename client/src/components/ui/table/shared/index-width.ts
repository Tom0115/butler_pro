let digitWidthCache: number | null = null;

function digitWidth(): number {
  if (digitWidthCache == null) {
    const ctx = document.createElement('canvas').getContext('2d');
    if (!ctx) return 8;
    ctx.font = `14px ${getComputedStyle(document.documentElement).fontFamily}`;
    let w = 8;
    for (const ch of '0123456789') w = Math.max(w, ctx.measureText(ch).width);
    digitWidthCache = w;
  }
  return digitWidthCache;
}

export function indexColumnWidth(
  minWidth: number,
  paddingX: number,
  maxValue: number,
): number {
  const digits = String(Math.max(1, maxValue)).length;
  const needed = paddingX * 2 + digits * digitWidth();
  return Math.max(minWidth, Math.ceil(needed / 4) * 4);
}
