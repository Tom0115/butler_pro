import { onBeforeUnmount, watch, type Ref } from 'vue';
import { computeTabbarScrollTarget, TABBAR_SCROLL_TOLERANCE } from './tabbar-scroll';

const DEFAULT_SETTLE_TIMEOUT = 1000;

export interface TabbarAutoScrollOptions {
  activeSelector: string;
  marginVar: string;
  isPaused: () => boolean;
  settleTimeout?: number;
  tolerance?: number;
}

export interface TabbarAutoScrollController {
  scrollActiveIntoView: () => void;
  cancel: () => void;
}

export function useTabbarAutoScroll(
  stripRef: Ref<HTMLElement | null>,
  options: TabbarAutoScrollOptions,
): TabbarAutoScrollController {
  const settleTimeout = options.settleTimeout ?? DEFAULT_SETTLE_TIMEOUT;
  const tolerance = options.tolerance ?? TABBAR_SCROLL_TOLERANCE;
  const reduceMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

  let pendingTarget: number | null = null;
  let settleTimer: ReturnType<typeof setTimeout> | null = null;
  let settleListener: (() => void) | null = null;
  let settleElement: HTMLElement | null = null;
  let settleToken = 0;

  function clearSettle() {
    settleToken += 1;
    if (settleTimer !== null) {
      clearTimeout(settleTimer);
      settleTimer = null;
    }
    if (settleListener && settleElement) {
      settleElement.removeEventListener('scrollend', settleListener);
    }
    settleListener = null;
    settleElement = null;
  }

  function cancel() {
    pendingTarget = null;
    clearSettle();
  }

  function stopInFlightScroll(el: HTMLElement) {
    el.scrollTo({ left: el.scrollLeft, behavior: 'auto' });
  }

  function interrupt() {
    const el = stripRef.value;
    const hadPending = pendingTarget !== null;
    cancel();
    if (el && hadPending) stopInFlightScroll(el);
  }

  function finalizeSettle(el: HTMLElement, target: number, token: number) {
    if (token !== settleToken) return;
    clearSettle();
    pendingTarget = null;
    if (Math.abs(el.scrollLeft - target) > tolerance) {
      el.scrollTo({ left: target, behavior: 'auto' });
    }
  }

  function startSmoothScroll(el: HTMLElement, target: number) {
    cancel();
    pendingTarget = target;
    const token = settleToken;
    const onScrollEnd = () => finalizeSettle(el, target, token);
    settleListener = onScrollEnd;
    settleElement = el;
    el.addEventListener('scrollend', onScrollEnd);
    settleTimer = setTimeout(() => {
      settleTimer = null;
      finalizeSettle(el, target, token);
    }, settleTimeout);
    el.scrollTo({ left: target, behavior: 'smooth' });
  }

  function readMargin(el: HTMLElement): number {
    const value = Number.parseFloat(getComputedStyle(el).getPropertyValue(options.marginVar));
    return Number.isFinite(value) && value > 0 ? value : 0;
  }

  function scrollActiveIntoView() {
    const el = stripRef.value;
    if (!el || options.isPaused()) {
      cancel();
      return;
    }
    const active = el.querySelector<HTMLElement>(options.activeSelector);
    if (!active) {
      cancel();
      return;
    }
    const result = computeTabbarScrollTarget({
      containerRect: el.getBoundingClientRect(),
      activeRect: active.getBoundingClientRect(),
      scrollLeft: el.scrollLeft,
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      margin: readMargin(el),
      tolerance,
    });
    if (!result) {
      const hadPending = pendingTarget !== null;
      cancel();
      if (hadPending) stopInFlightScroll(el);
      return;
    }
    if (pendingTarget !== null && Math.abs(pendingTarget - result.target) <= tolerance) return;
    if (reduceMotionQuery.matches || document.hidden) {
      cancel();
      el.scrollTo({ left: result.target, behavior: 'auto' });
      return;
    }
    startSmoothScroll(el, result.target);
  }

  function attachUserIntentListeners(el: HTMLElement) {
    el.addEventListener('wheel', interrupt, { passive: true });
    el.addEventListener('pointerdown', interrupt);
    el.addEventListener('touchstart', interrupt, { passive: true });
  }

  function detachUserIntentListeners(el: HTMLElement) {
    el.removeEventListener('wheel', interrupt);
    el.removeEventListener('pointerdown', interrupt);
    el.removeEventListener('touchstart', interrupt);
  }

  watch(
    stripRef,
    (el, previous) => {
      if (previous) detachUserIntentListeners(previous);
      if (el) attachUserIntentListeners(el);
    },
    { immediate: true, flush: 'post' },
  );

  watch(
    () => options.isPaused(),
    (paused) => {
      if (paused) interrupt();
    },
  );

  onBeforeUnmount(() => {
    cancel();
    const el = stripRef.value;
    if (el) detachUserIntentListeners(el);
  });

  return { scrollActiveIntoView, cancel };
}
