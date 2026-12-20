import { computed, onMounted, type ComputedRef, type Ref } from 'vue';
import { useEventListener, useResizeObserver } from '@vueuse/core';
import { isPinnedEdge, type StickyOffset } from '../core/column-geometry';

export function useStickyShadow<Col extends { key: string }>(options: {
  columns: ComputedRef<Col[]>;
  pinOf: (key: string) => 'left' | 'right' | null;
  offsets: ComputedRef<Map<string, StickyOffset>>;
  relayout: () => void;
  rootEl: Ref<HTMLElement | null>;
  wrapEl: Ref<HTMLDivElement | null>;
  tableEl: Ref<HTMLTableElement | null>;
  showSelCol: boolean;
  showIdxCol: boolean;
}) {
  const { columns } = options;

  function stickyStyle(col: Col): Record<string, string> | undefined {
    const offset = options.offsets.value.get(col.key);
    if (!offset) return undefined;
    if (offset.side === 'left') {
      return {
        left: `calc(var(--pt-sel-w, 0px) + var(--pt-idx-w, 0px) + ${Math.round(offset.px)}px)`,
      };
    }
    return { right: `${Math.round(offset.px)}px` };
  }

  function isPinEdge(col: Col, side: 'left' | 'right'): boolean {
    return isPinnedEdge(columns.value, options.pinOf, col.key, side);
  }

  const hasPinLeftData = computed(() =>
    columns.value.some((c) => options.pinOf(c.key) === 'left'),
  );
  const idxIsPinStartEdge = computed(() => !hasPinLeftData.value && options.showIdxCol);
  const selIsPinStartEdge = computed(
    () => !hasPinLeftData.value && !options.showIdxCol && options.showSelCol,
  );

  function refreshEdges() {
    const el = options.wrapEl.value;
    if (!el || !options.rootEl.value) return;
    const atStart = el.scrollLeft <= 0;
    const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1;
    options.rootEl.value.classList.toggle('is-scroll-start', !atStart);
    options.rootEl.value.classList.toggle('is-scroll-end', atEnd);
  }

  useEventListener(options.wrapEl, 'scroll', refreshEdges, { passive: true });
  useResizeObserver(options.wrapEl, () => options.relayout());
  useResizeObserver(options.tableEl, () => options.relayout());

  onMounted(() => {
    refreshEdges();
  });

  return {
    stickyStyle,
    isPinEdge,
    idxIsPinStartEdge,
    selIsPinStartEdge,
    refreshEdges,
  };
}
