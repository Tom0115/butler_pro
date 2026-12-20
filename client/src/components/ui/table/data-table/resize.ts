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
