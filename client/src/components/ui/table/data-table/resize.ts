import { clampColumnWidth } from './columns';

export function resizeWidthAt(
  startWidth: number,
  deltaX: number,
  inverted: boolean,
  minWidth?: number,
): number {
  const delta = inverted ? -deltaX : deltaX;
  return clampColumnWidth(startWidth + delta, minWidth);
}

export function snappedLineWidth(dpr: number, cssPx = 2): number {
  const ratio = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  const devicePx = Math.max(1, Math.round(cssPx * ratio));
  return devicePx / ratio;
}
