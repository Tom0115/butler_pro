export interface ScrollAxisMetrics {
  viewport: number;
  content: number;
  offset: number;
}

export interface ScrollbarInput extends ScrollAxisMetrics {
  track: number;
  minThumb?: number;
}

export interface ScrollThumbGeometry {
  visible: boolean;
  size: number;
  offset: number;
}

export interface ScrollEdgeState {
  scrolled: boolean;
  atEnd: boolean;
}

interface ScrollEdgeInput {
  offset: number;
  viewport: number;
  content: number;
}

export const MIN_SCROLLBAR_THUMB = 24;
export const SCROLL_OVERFLOW_EPSILON = 1;

function maxScrollOf(viewport: number, content: number): number {
  return Math.max(0, content - viewport);
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function resolveScrollEdges(input: ScrollEdgeInput): ScrollEdgeState {
  const maxScroll = maxScrollOf(input.viewport, input.content);
  if (maxScroll <= SCROLL_OVERFLOW_EPSILON) {
    return { scrolled: false, atEnd: true };
  }
  return {
    scrolled: input.offset > SCROLL_OVERFLOW_EPSILON,
    atEnd: input.offset >= maxScroll - SCROLL_OVERFLOW_EPSILON,
  };
}

export function scrollThumbGeometry(input: ScrollbarInput): ScrollThumbGeometry {
  const maxScroll = maxScrollOf(input.viewport, input.content);
  if (input.viewport <= 0 || input.track <= 0 || maxScroll <= SCROLL_OVERFLOW_EPSILON) {
    return { visible: false, size: 0, offset: 0 };
  }
  const minSize = Math.min(input.track, Math.max(1, input.minThumb ?? MIN_SCROLLBAR_THUMB));
  const size = Math.min(
    input.track,
    Math.max(minSize, (input.track * input.viewport) / input.content),
  );
  const travel = Math.max(0, input.track - size);
  const ratio = clampNumber(input.offset / maxScroll, 0, 1);
  return { visible: true, size, offset: travel * ratio };
}

export function scrollForThumbOffset(input: ScrollbarInput, thumbOffset: number): number {
  const maxScroll = maxScrollOf(input.viewport, input.content);
  if (maxScroll <= 0 || input.track <= 0) return 0;
  const thumb = scrollThumbGeometry({ ...input, offset: 0 });
  const travel = Math.max(0, input.track - thumb.size);
  const ratio = travel > 0 ? clampNumber(thumbOffset / travel, 0, 1) : 0;
  return ratio * maxScroll;
}

export function thumbOffsetForPointer(input: ScrollbarInput, pointer: number): number {
  const thumb = scrollThumbGeometry({ ...input, offset: 0 });
  const travel = Math.max(0, input.track - thumb.size);
  return clampNumber(pointer - thumb.size / 2, 0, travel);
}
