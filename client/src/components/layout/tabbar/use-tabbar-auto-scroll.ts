import { onBeforeUnmount, onMounted, watch, type Ref } from 'vue';
import { scale } from '@/styles/tokens';
import { tabIdentityOf, type TabRecord } from '@/stores/tabbar';
import { computeTabbarScrollTarget, TABBAR_SCROLL_TOLERANCE } from './tabbar-scroll';
import { TabbarScrollDriver, type TabbarRevealBehavior } from './tabbar-scroll-driver';
import { TAB_ACTIVE_SELECTOR, TABBAR_SHADOW_MARGIN_VAR } from './tabbar-dom';

export interface TabbarAutoScrollStoreLike {
  tabs: TabRecord[];
  isTabActive(tab: TabRecord): boolean;
}

export interface TabbarAutoScrollOptions {
  stripRef: Ref<HTMLElement | null>;
  store: TabbarAutoScrollStoreLike;
  dragging: Ref<boolean>;
  activeSelector?: string;
  marginVar?: string;
  onContainerResize?: () => void;
}

export function tabbarStructureKey(store: TabbarAutoScrollStoreLike): string {
  return store.tabs
    .map((tab) =>
      [tabIdentityOf(tab), tab.fullPath, tab.title, tab.entity ?? '', store.isTabActive(tab) ? '1' : '0'].join('\u0000'),
    )
    .join('\u0001');
}

const FALLBACK_REVEAL_DURATION_MS = 200;
const SETTLE_TIMEOUT_MS = 1000;

export function useTabbarAutoScroll(options: TabbarAutoScrollOptions): void {
  const { stripRef, store, dragging } = options;
  const activeSelector = options.activeSelector ?? TAB_ACTIVE_SELECTOR;
  const marginVar = options.marginVar ?? TABBAR_SHADOW_MARGIN_VAR;
  const reduceMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const revealDurationMs = Number.parseFloat(scale.motion.tabReveal);

  let scheduledBehavior: TabbarRevealBehavior | null = null;
  let frameCancel: (() => void) | null = null;
  let resizeObserver: ResizeObserver | null = null;

  function readMargin(el: HTMLElement): number {
    const value = Number.parseFloat(getComputedStyle(el).getPropertyValue(marginVar));
    return Number.isFinite(value) && value > 0 ? value : 0;
  }

  function measure(): { target: number } | null {
    const el = stripRef.value;
    if (!el) return null;
    const active = el.querySelector<HTMLElement>(activeSelector);
    if (!active) return null;
    const result = computeTabbarScrollTarget({
      containerRect: el.getBoundingClientRect(),
      activeRect: active.getBoundingClientRect(),
      scrollLeft: el.scrollLeft,
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      margin: readMargin(el),
      tolerance: TABBAR_SCROLL_TOLERANCE,
    });
    return result ? { target: result.target } : null;
  }

  const driver = new TabbarScrollDriver({
    measure,
    requestFrame: (callback) => {
      const id = requestAnimationFrame((now) => callback(now));
      return () => cancelAnimationFrame(id);
    },
    scheduleTimer: (callback, ms) => {
      const id = setTimeout(callback, ms);
      return () => clearTimeout(id);
    },
    onVisibilityChange: (listener) => {
      document.addEventListener('visibilitychange', listener);
      return () => document.removeEventListener('visibilitychange', listener);
    },
    prefersReducedMotion: () => reduceMotionQuery.matches,
    isDocumentHidden: () => document.hidden,
    durationMs: Number.isFinite(revealDurationMs) && revealDurationMs > 0 ? revealDurationMs : FALLBACK_REVEAL_DURATION_MS,
    settleTimeoutMs: SETTLE_TIMEOUT_MS,
  });

  function scheduleReveal(behavior: TabbarRevealBehavior) {
    scheduledBehavior =
      scheduledBehavior === null || (scheduledBehavior === 'smooth' && behavior === 'smooth')
        ? behavior
        : 'auto';
    if (frameCancel) return;
    const frameId = requestAnimationFrame(() => {
      frameCancel = null;
      const behaviorToRun = scheduledBehavior;
      scheduledBehavior = null;
      if (!stripRef.value || dragging.value || behaviorToRun === null) return;
      driver.reveal(behaviorToRun);
    });
    frameCancel = () => cancelAnimationFrame(frameId);
  }

  watch(
    stripRef,
    (el) => {
      driver.bind(el);
      resizeObserver?.disconnect();
      if (el) {
        resizeObserver = new ResizeObserver(() => {
          options.onContainerResize?.();
          scheduleReveal('auto');
        });
        resizeObserver.observe(el);
      } else {
        resizeObserver = null;
      }
    },
    { immediate: true, flush: 'post' },
  );

  watch(
    () => tabbarStructureKey(store),
    () => scheduleReveal('smooth'),
    { flush: 'post' },
  );

  watch(dragging, (isDragging) => {
    if (isDragging) driver.cancel();
    else scheduleReveal('auto');
  });

  onMounted(() => scheduleReveal('auto'));

  onBeforeUnmount(() => {
    if (frameCancel) {
      frameCancel();
      frameCancel = null;
    }
    scheduledBehavior = null;
    resizeObserver?.disconnect();
    resizeObserver = null;
    driver.destroy();
  });
}
