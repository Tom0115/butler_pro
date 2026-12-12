import { ref, type Ref } from 'vue';

/**
 * 页签条溢出横移手势（按住左键拖动整条 + 滚轮横移），纯 DOM 手势件、不感知页签业务：
 * - 仅在页签溢出（scrollWidth > clientWidth）时启用——未溢出不进 pan，换位拖拽照常；
 * - 4px 位移阈值区分"点击"与"拖动"；
 * - pan 结束后的 click 是拖动残留：置 didPan，由消费方在 capture 阶段调 onClickCapture 吞掉该次点击；
 * - pan 判定期间（panIntent）在 capture 阶段取消原生 dragstart——pan 优先于换位拖拽。
 */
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
    if (!panIntent && Math.abs(dx) <= 4) return; // 位移阈值：小于则视为点击
    if (el.scrollWidth <= el.clientWidth) return; // 未溢出：不进 pan，保留换位拖拽
    if (!panIntent) {
      panIntent = true;
      panning.value = true;
    }
    el.scrollLeft = panStart.scrollLeft - dx;
  }
  function endPan() {
    if (panIntent) didPan = true; // pan 结束后的 click 是拖动残留，须吞掉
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
