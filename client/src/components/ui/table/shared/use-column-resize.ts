import { nextTick, watch, type Ref } from 'vue';
import { MIN_COLUMN_WIDTH, parsePxWidth } from '../core/column-geometry';

export interface ResizeColumnSpec {
  key: string;
  minWidth?: number;
  resizable?: boolean;
  slot?: string;
}

interface ResizeDrag<Col extends ResizeColumnSpec> {
  col: Col;
  neighbor: Col | null;
  colEl: HTMLTableColElement;
  neighborEl: HTMLTableColElement | null;
  handle: HTMLElement;
  inverted: boolean;
  startX: number;
  startWidth: number;
  neighborStartWidth: number;
  delta: number;
  raf: number;
  widths: Map<string, number>;
}

export const MIN_COL_WIDTH = MIN_COLUMN_WIDTH;
export const AUTOSIZE_MAX = 480;
export const PIN_CENTER_FLOOR = 50;

export async function whenFontReady(el: Element | null): Promise<void> {
  const fonts = document.fonts;
  if (!fonts || !el) return;
  const style = getComputedStyle(el);
  const spec = `${style.fontSize} ${style.fontFamily}`;
  await Promise.all([fonts.load(spec).catch(() => undefined), fonts.ready]);
}

export function useColumnResize<Col extends ResizeColumnSpec>(options: {
  columns: () => Col[];
  leadColumnWidth: () => number;
  tableEl: Ref<HTMLTableElement | null>;
  containerEl: Ref<HTMLDivElement | null>;
  widthOf: (col: Col) => string | undefined;
  fillerEl: Ref<HTMLTableColElement | null>;
  pinnedOf: (col: Col) => boolean;
  commitWidths: (entries: Record<string, number>) => void;
  resetWidth: (key: string) => void;
  contentTexts: (col: Col) => string[];
  onLayoutChange?: () => void;
  onDragFrame?: (widths: Map<string, number>) => void;
}) {
  const { tableEl } = options;

  function definedPx(col: Col): number | undefined {
    return parsePxWidth(options.widthOf(col)) ?? undefined;
  }

  function renderedWidthOf(key: string): number {
    const colEl = colEls.get(key);
    const table = tableEl.value;
    const group = colEl?.parentElement;
    if (!colEl || !table || !group) return MIN_COL_WIDTH;
    const ths = table.querySelectorAll<HTMLTableCellElement>('thead th');
    const th = ths[Array.prototype.indexOf.call(group.children, colEl)];
    const w = th?.getBoundingClientRect().width ?? 0;
    return w > 0 ? Math.round(w) : MIN_COL_WIDTH;
  }

  function pixelWidth(col: Col): number {
    return definedPx(col) ?? renderedWidthOf(col.key);
  }

  function clampWidth(col: Col, width: number): number {
    return Math.max(col.minWidth ?? MIN_COL_WIDTH, Math.round(width));
  }

  const colEls = new Map<string, HTMLTableColElement>();
  function setColEl(key: string) {
    return (el: unknown) => {
      if (el) colEls.set(key, el as HTMLTableColElement);
      else colEls.delete(key);
    };
  }

  let drag: ResizeDrag<Col> | null = null;

  function totalWidth(widths: Map<string, number>, excludeKey: string | null): number {
    let sum = options.leadColumnWidth();
    for (const c of options.columns()) {
      const asFloor = options.widthOf(c) == null && c.key !== excludeKey;
      const live = asFloor ? undefined : widths.get(c.key);
      sum += Math.round(live ?? definedPx(c) ?? MIN_COL_WIDTH);
    }
    return sum;
  }

  function pinnedCapFor(col: Col, widths: Map<string, number> | null): number {
    if (!options.pinnedOf(col)) return Infinity;
    const cw = options.containerEl.value?.clientWidth ?? 0;
    if (cw <= 0) return Infinity;
    let others = 0;
    for (const c of options.columns()) {
      if (c.key === col.key || !options.pinnedOf(c)) continue;
      const live = widths?.get(c.key);
      others += Math.round(live ?? definedPx(c) ?? MIN_COL_WIDTH);
    }
    return Math.max(MIN_COL_WIDTH, cw - PIN_CENTER_FLOOR - others);
  }

  function applyTableLayout(live: Map<string, number> | null, excludeKey: string | null) {
    const table = tableEl.value;
    if (!table) return;
    const cols = options.columns();
    const sum = totalWidth(live ?? new Map<string, number>(), excludeKey);
    table.style.minWidth = `${sum}px`;
    const elasticInDom = cols.some((c) => options.widthOf(c) == null && c.key !== excludeKey);
    const filler = options.fillerEl.value;
    if (filler) filler.style.width = elasticInDom ? '0px' : 'auto';
    table.style.width = cols.length > 0 ? '' : `${sum}px`;
    options.onLayoutChange?.();
  }

  function relayout() {
    if (drag) return;
    applyTableLayout(null, null);
  }

  watch(options.columns, () => void nextTick(() => relayout()), { immediate: true });

  function neighborOf(col: Col): Col | null {
    const cols = options.columns();
    const idx = cols.findIndex((c) => c.key === col.key);
    if (idx < 0) return null;
    const next = cols[idx + 1];
    if (next && definedPx(next) != null) return next;
    const prev = cols[idx - 1];
    if (prev && definedPx(prev) != null) return prev;
    return null;
  }

  function onResizeStart(e: PointerEvent, col: Col, inverted = false) {
    if (drag || col.resizable === false || e.button !== 0) return;
    const colEl = colEls.get(col.key);
    const handle = e.currentTarget as HTMLElement | null;
    if (!colEl || !handle) return;
    e.preventDefault();
    const widths = new Map(options.columns().map((c) => [c.key, pixelWidth(c)] as const));
    const startWidth = widths.get(col.key) ?? MIN_COL_WIDTH;
    colEl.style.width = `${startWidth}px`;
    const shiftMode = e.shiftKey;
    const neighbor = shiftMode ? neighborOf(col) : null;
    const neighborEl = neighbor ? (colEls.get(neighbor.key) ?? null) : null;
    let neighborStartWidth = 0;
    if (neighbor && neighborEl) {
      neighborStartWidth = widths.get(neighbor.key) ?? MIN_COL_WIDTH;
      neighborEl.style.width = `${neighborStartWidth}px`;
    }
    drag = {
      col,
      neighbor: neighbor && neighborEl ? neighbor : null,
      colEl,
      neighborEl,
      handle,
      inverted,
      startX: e.clientX,
      startWidth,
      neighborStartWidth,
      delta: 0,
      raf: 0,
      widths,
    };
    handle.classList.add('is-resizing');
    handle.setPointerCapture(e.pointerId);
    handle.addEventListener('pointermove', onResizeMove);
    handle.addEventListener('pointerup', onResizeEnd);
    handle.addEventListener('pointercancel', onResizeEnd);
    applyTableLayout(widths, col.key);
    options.onDragFrame?.(widths);
  }

  function onResizeMove(e: PointerEvent) {
    const d = drag;
    if (!d) return;
    d.delta = (e.clientX - d.startX) * (d.inverted ? -1 : 1);
    if (d.raf) return;
    d.raf = requestAnimationFrame(() => {
      d.raf = 0;
      if (drag !== d) return;
      const width = clampWidth(
        d.col,
        Math.min(d.startWidth + d.delta, pinnedCapFor(d.col, d.widths)),
      );
      d.colEl.style.width = `${width}px`;
      d.widths.set(d.col.key, width);
      if (d.neighbor && d.neighborEl) {
        const neighborWidth = clampWidth(
          d.neighbor,
          Math.min(d.neighborStartWidth - d.delta, pinnedCapFor(d.neighbor, d.widths)),
        );
        d.neighborEl.style.width = `${neighborWidth}px`;
        d.widths.set(d.neighbor.key, neighborWidth);
      }
      applyTableLayout(d.widths, d.col.key);
      options.onDragFrame?.(d.widths);
    });
  }

  function onResizeEnd() {
    const d = drag;
    if (!d) return;
    drag = null;
    if (d.raf) cancelAnimationFrame(d.raf);
    d.handle.classList.remove('is-resizing');
    d.handle.removeEventListener('pointermove', onResizeMove);
    d.handle.removeEventListener('pointerup', onResizeEnd);
    d.handle.removeEventListener('pointercancel', onResizeEnd);
    if (Math.abs(d.delta) < 1) {
      d.colEl.style.width = options.widthOf(d.col) ?? '';
      if (d.neighborEl) d.neighborEl.style.width = options.widthOf(d.neighbor!) ?? '';
      relayout();
      return;
    }
    const width = clampWidth(
      d.col,
      Math.min(d.startWidth + d.delta, pinnedCapFor(d.col, d.widths)),
    );
    const entries: Record<string, number> = { [d.col.key]: width };
    d.colEl.style.width = `${width}px`;
    d.widths.set(d.col.key, width);
    if (d.neighbor && d.neighborEl) {
      const neighborWidth = clampWidth(
        d.neighbor,
        Math.min(d.neighborStartWidth - d.delta, pinnedCapFor(d.neighbor, d.widths)),
      );
      entries[d.neighbor.key] = neighborWidth;
      d.neighborEl.style.width = `${neighborWidth}px`;
      d.widths.set(d.neighbor.key, neighborWidth);
    }
    options.commitWidths(entries);
    relayout();
  }

  function measureAutoSize(col: Col): number {
    const table = tableEl.value;
    const texts = options.contentTexts(col);
    if (!table || !texts.length) return clampWidth(col, pixelWidth(col));
    const style = getComputedStyle(table);
    const font = `${style.fontSize} ${style.fontFamily}`;
    const ctx = autosizeCanvas()?.getContext('2d');
    let max = 0;
    if (ctx) {
      ctx.font = font;
      for (const t of texts) max = Math.max(max, ctx.measureText(t).width);
    }
    if (max <= 0) return clampWidth(col, pixelWidth(col));
    const pad = parseFloat(style.getPropertyValue('--pt-cell-pad-x')) || 8;
    return Math.min(
      AUTOSIZE_MAX,
      Math.max(col.minWidth ?? MIN_COL_WIDTH, Math.ceil(max + pad * 2 + 2)),
    );
  }

  let canvasEl: HTMLCanvasElement | null = null;
  function autosizeCanvas(): HTMLCanvasElement | null {
    if (!canvasEl) {
      try {
        canvasEl = document.createElement('canvas');
      } catch {
        return null;
      }
    }
    return canvasEl;
  }

  function onHandleDblclick(e: MouseEvent, col: Col) {
    if (e.shiftKey) {
      const colEl = colEls.get(col.key);
      if (colEl) colEl.style.width = options.widthOf(col) ?? '';
      options.resetWidth(col.key);
      void nextTick(() => relayout());
      return;
    }
    autosizeColumn(col);
  }

  function autosizeValueOf(col: Col, widths: Map<string, number> | null): number {
    let width = Math.min(measureAutoSize(col), pinnedCapFor(col, widths));
    if (col.slot) width = Math.max(width, pixelWidth(col));
    return clampWidth(col, width);
  }

  function autosizeColumn(col: Col): void {
    const width = autosizeValueOf(col, null);
    const colEl = colEls.get(col.key);
    if (colEl) colEl.style.width = `${width}px`;
    options.commitWidths({ [col.key]: width });
    void nextTick(() => relayout());
  }

  function autosizeAll(): void {
    const widths = new Map<string, number>();
    for (const col of options.columns()) {
      if (options.pinnedOf(col)) continue;
      widths.set(col.key, autosizeValueOf(col, widths));
    }
    for (const col of options.columns()) {
      if (widths.has(col.key)) continue;
      widths.set(col.key, autosizeValueOf(col, widths));
    }
    options.commitWidths(Object.fromEntries(widths));
    void nextTick(() => relayout());
  }

  function onHandleKeydown(e: KeyboardEvent, col: Col, inverted = false) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    e.preventDefault();
    const sign = (e.key === 'ArrowRight' ? 1 : -1) * (inverted ? -1 : 1);
    const step = sign * (e.shiftKey ? 10 : 2);
    const width = clampWidth(col, Math.min(pixelWidth(col) + step, pinnedCapFor(col, null)));
    const colEl = colEls.get(col.key);
    if (colEl) colEl.style.width = `${width}px`;
    options.commitWidths({ [col.key]: width });
    void nextTick(() => relayout());
  }

  return {
    setColEl,
    onResizeStart,
    onHandleDblclick,
    onHandleKeydown,
    relayout,
    autosizeValueOf,
    autosizeColumn,
    autosizeAll,
  };
}
