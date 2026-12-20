import { nextTick, type Ref } from 'vue';
import { clampScrollOffset } from '../core/scrollbar';

export function useTableViewport(options: {
  wrapEl: Ref<HTMLElement | null>;
  refresh: () => void;
}) {
  function clamp(): void {
    const el = options.wrapEl.value;
    if (!el) return;
    const top = clampScrollOffset(el.scrollTop, el.clientHeight, el.scrollHeight);
    const left = clampScrollOffset(el.scrollLeft, el.clientWidth, el.scrollWidth);
    if (top !== el.scrollTop) el.scrollTop = top;
    if (left !== el.scrollLeft) el.scrollLeft = left;
  }

  function refresh(): void {
    clamp();
    options.refresh();
  }

  function scrollToTop(): void {
    const el = options.wrapEl.value;
    if (el && el.scrollTop !== 0) el.scrollTop = 0;
    refresh();
  }

  function scrollTo(position: { top?: number; left?: number }): void {
    const el = options.wrapEl.value;
    if (!el) return;
    if (position.top != null) el.scrollTop = Math.max(0, position.top);
    if (position.left != null) el.scrollLeft = Math.max(0, position.left);
    refresh();
  }

  function scrollToRow(index: number): void {
    const el = options.wrapEl.value;
    if (!el) return;
    const row = el.querySelectorAll<HTMLElement>('tbody tr')[index];
    if (!row) return;
    row.scrollIntoView({ block: 'nearest' });
    refresh();
  }

  function refreshAfterLayout(): void {
    void nextTick(() => refresh());
  }

  return { clamp, refresh, scrollToTop, scrollTo, scrollToRow, refreshAfterLayout };
}
