import { onBeforeUnmount, ref } from 'vue';
import { resizeWidthAt } from './resize';
import type { DataTableColumn, TableLayoutItem } from './types';

interface ResizeDrag<Row extends object> {
  item: TableLayoutItem<Row>;
  column: DataTableColumn<Row>;
  handle: HTMLElement;
  pointerId: number;
  startX: number;
  startWidth: number;
  lastX: number;
  inverted: boolean;
  raf: number;
}

export interface ColumnResizePreview {
  key: string;
  width: number;
}

export function useColumnResize<Row extends object>(options: {
  onCommit: (key: string, width: number) => void;
  onReset: (key: string) => void;
}) {
  const preview = ref<ColumnResizePreview | null>(null);
  let drag: ResizeDrag<Row> | null = null;

  function widthAt(state: ResizeDrag<Row>, clientX: number): number {
    return resizeWidthAt(
      state.startWidth,
      clientX - state.startX,
      state.inverted,
      state.column.minWidth,
    );
  }

  function removeListeners(state: ResizeDrag<Row>): void {
    state.handle.removeEventListener('pointermove', onPointerMove);
    state.handle.removeEventListener('pointerup', onPointerEnd);
    state.handle.removeEventListener('pointercancel', onPointerEnd);
    if (state.raf) cancelAnimationFrame(state.raf);
    state.raf = 0;
  }

  function releaseCapture(state: ResizeDrag<Row>): void {
    try {
      if (state.handle.hasPointerCapture?.(state.pointerId)) {
        state.handle.releasePointerCapture(state.pointerId);
      }
    } catch {
      return;
    }
  }

  function onPointerMove(event: PointerEvent): void {
    const state = drag;
    if (!state || event.pointerId !== state.pointerId) return;
    state.lastX = event.clientX;
    if (state.raf) return;
    state.raf = requestAnimationFrame(() => {
      const active = drag;
      if (!active || active !== state) return;
      active.raf = 0;
      preview.value = { key: active.item.key, width: widthAt(active, active.lastX) };
    });
  }

  function onPointerEnd(event: PointerEvent): void {
    const state = drag;
    if (!state || event.pointerId !== state.pointerId) return;
    drag = null;
    removeListeners(state);
    releaseCapture(state);
    preview.value = null;
    if (event.type === 'pointercancel') return;
    const width = widthAt(state, event.clientX);
    if (Math.abs(width - state.startWidth) >= 1) options.onCommit(state.item.key, width);
  }

  function onResizeStart(event: PointerEvent, item: TableLayoutItem<Row>): void {
    if (event.button !== 0 || drag || item.kind !== 'data' || !item.column) return;
    const handle = event.currentTarget as HTMLElement | null;
    if (!handle) return;
    event.preventDefault();
    drag = {
      item,
      column: item.column,
      handle,
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: item.width,
      lastX: event.clientX,
      inverted: item.pin === 'right',
      raf: 0,
    };
    preview.value = { key: item.key, width: item.width };
    handle.setPointerCapture?.(event.pointerId);
    handle.addEventListener('pointermove', onPointerMove);
    handle.addEventListener('pointerup', onPointerEnd);
    handle.addEventListener('pointercancel', onPointerEnd);
  }

  function onHandleDblclick(event: MouseEvent, item: TableLayoutItem<Row>): void {
    event.preventDefault();
    event.stopPropagation();
    if (drag || item.kind !== 'data' || !item.column) return;
    options.onReset(item.key);
  }

  onBeforeUnmount(() => {
    const state = drag;
    drag = null;
    preview.value = null;
    if (!state) return;
    removeListeners(state);
    releaseCapture(state);
  });

  return { preview, onResizeStart, onHandleDblclick };
}
