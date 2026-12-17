import { nextTick, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue';
import { tabbarStructureKey, type TabbarAutoScrollStoreLike } from './use-tabbar-auto-scroll';

export interface TabbarEdgeShadowsOptions {
  stripRef: Ref<HTMLElement | null>;
  store: TabbarAutoScrollStoreLike;
}

export function useTabbarEdgeShadows(options: TabbarEdgeShadowsOptions) {
  const { stripRef, store } = options;
  const overflowed = ref(false);
  const moreStart = ref(false);
  const moreEnd = ref(false);
  const scrollTimelineSupported = CSS.supports('animation-timeline', 'scroll()');
  let fadeObserver: IntersectionObserver | null = null;

  function updateOverflowState() {
    const el = stripRef.value;
    if (el) overflowed.value = el.scrollWidth > el.clientWidth;
  }

  function rebindFadeObserver() {
    const el = stripRef.value;
    if (!el) return;
    fadeObserver?.disconnect();
    const first = el.firstElementChild;
    const last = el.lastElementChild;
    if (!first || !last) {
      moreStart.value = false;
      moreEnd.value = false;
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const hidden = entry.intersectionRatio < 1;
          if (entry.target === first) moreStart.value = hidden;
          else moreEnd.value = hidden;
        }
      },
      { root: el, threshold: 1, rootMargin: '1px' },
    );
    observer.observe(first);
    observer.observe(last);
    fadeObserver = observer;
  }

  onMounted(() => {
    void nextTick(() => {
      updateOverflowState();
      if (!scrollTimelineSupported) rebindFadeObserver();
    });
  });

  watch(
    () => tabbarStructureKey(store),
    () => {
      updateOverflowState();
      if (!scrollTimelineSupported) rebindFadeObserver();
    },
    { flush: 'post' },
  );

  onBeforeUnmount(() => {
    fadeObserver?.disconnect();
    fadeObserver = null;
  });

  return { overflowed, moreStart, moreEnd, scrollTimelineSupported, updateOverflowState };
}
