import { ref, type Ref } from 'vue';

const PAN_INTENT_THRESHOLD_PX = 4;

export function useTabbarPan(stripRef: Ref<HTMLElement | null>) {
  const panning = ref(false);
  let panStart: { x: number; scrollLeft: number } | null = null;
  let panIntent = false;
  let didPan = false;

  function onPanPointerdown(e: PointerEvent) {
    if (e.button !== 0) return;
    didPan = false;
    panIntent = false;
    const el = stripRef.value;
    panStart = el ? { x: e.clientX, scrollLeft: el.scrollLeft } : null;
  }

  function onPanPointermove(e: PointerEvent) {
    if (!panStart) return;
    const el = stripRef.value;
    if (!el) return;
    const dx = e.clientX - panStart.x;
    if (!panIntent && Math.abs(dx) <= PAN_INTENT_THRESHOLD_PX) return;
    if (el.scrollWidth <= el.clientWidth) return;
    if (!panIntent) {
      panIntent = true;
      panning.value = true;
    }
    el.scrollLeft = panStart.scrollLeft - dx;
  }

  function endPan() {
    if (panIntent) didPan = true;
    panStart = null;
    panIntent = false;
    panning.value = false;
  }

  function onClickCapture(e: MouseEvent) {
    if (didPan) {
      e.stopPropagation();
      e.preventDefault();
      didPan = false;
    }
  }

  function onDragstartCapture(e: DragEvent) {
    if (panIntent) {
      e.preventDefault();
      e.stopPropagation();
    }
  }

  function onWheel(e: WheelEvent) {
    const el = stripRef.value;
    if (!el || el.scrollWidth <= el.clientWidth) return;
    el.scrollLeft += Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
  }

  return { panning, onPanPointerdown, onPanPointermove, endPan, onClickCapture, onDragstartCapture, onWheel };
}
