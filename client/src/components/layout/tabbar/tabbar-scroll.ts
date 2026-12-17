export interface TabbarScrollRect {
  left: number;
  right: number;
}

export interface TabbarScrollInput {
  containerRect: TabbarScrollRect;
  activeRect: TabbarScrollRect;
  scrollLeft: number;
  scrollWidth: number;
  clientWidth: number;
  margin: number;
  tolerance?: number;
}

export interface TabbarScrollTarget {
  target: number;
  delta: number;
}

export const TABBAR_SCROLL_TOLERANCE = 1;

export function computeTabbarScrollTarget(input: TabbarScrollInput): TabbarScrollTarget | null {
  const { containerRect, activeRect, scrollLeft, scrollWidth, clientWidth, margin } = input;
  const tolerance = input.tolerance ?? TABBAR_SCROLL_TOLERANCE;
  if (clientWidth <= 0 || scrollWidth <= clientWidth) return null;
  const containerWidth = containerRect.right - containerRect.left;
  if (containerWidth <= 0) return null;
  const safeMargin = Math.min(Math.max(margin, 0), containerWidth / 2);
  const safeLeft = containerRect.left + safeMargin;
  const safeRight = containerRect.right - safeMargin;
  let delta = 0;
  if (activeRect.left < safeLeft) delta = activeRect.left - safeLeft;
  else if (activeRect.right > safeRight) delta = activeRect.right - safeRight;
  else return null;
  const maxScrollLeft = Math.max(0, scrollWidth - clientWidth);
  const target = Math.min(Math.max(scrollLeft + delta, 0), maxScrollLeft);
  const actualDelta = target - scrollLeft;
  if (Math.abs(actualDelta) <= tolerance) return null;
  return { target, delta: actualDelta };
}
