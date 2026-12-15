import type { Ref } from 'vue';

const EDGE_ZONE_PX = 48;
const MAX_SPEED_PX_PER_SECOND = 640;
const MAX_STEP_SECONDS = 0.1;

export function useTabbarAutoscroll(stripRef: Ref<HTMLElement | null>, onScrolled: () => void) {
  let pointerX = 0;
  let rafId: number | null = null;
  let lastTime = 0;

  function step(time: number) {
    const el = stripRef.value;
    if (!el) {
      stop();
      return;
    }
    const dt = Math.min(lastTime ? (time - lastTime) / 1000 : 0, MAX_STEP_SECONDS);
    lastTime = time;
    const max = el.scrollWidth - el.clientWidth;
    if (max <= 0) {
      stop();
      return;
    }
    const rect = el.getBoundingClientRect();
    const zone = Math.min(EDGE_ZONE_PX, el.clientWidth / 3);
    const leftDepth = zone - (pointerX - rect.left);
    const rightDepth = zone - (rect.right - pointerX);
    const before = el.scrollLeft;
    if (leftDepth > 0 && el.scrollLeft > 0) {
      el.scrollLeft -= Math.min(leftDepth / zone, 1) * MAX_SPEED_PX_PER_SECOND * dt;
    } else if (rightDepth > 0 && el.scrollLeft < max) {
      el.scrollLeft += Math.min(rightDepth / zone, 1) * MAX_SPEED_PX_PER_SECOND * dt;
    }
    if (el.scrollLeft !== before) onScrolled();
    rafId = requestAnimationFrame(step);
  }

  function update(x: number) {
    pointerX = x;
    if (rafId == null) {
      lastTime = 0;
      rafId = requestAnimationFrame(step);
    }
  }

  function stop() {
    if (rafId != null) cancelAnimationFrame(rafId);
    rafId = null;
    lastTime = 0;
  }

  return { update, stop };
}
