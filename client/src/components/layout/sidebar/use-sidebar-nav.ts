import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { NAV_ENTRIES } from '@/app/nav-registry';
import { findEntryKeyByRoute } from '@/app/nav-selectors';
import type { NavEntry } from '@/app/nav-types';
import { scale } from '@/styles/tokens';

const RESET_DELAY = 140;
const PANEL_TOP_GAP = 8;
const PANEL_BOTTOM_MARGIN = 12;

export function useSidebarNav() {
  const route = useRoute();
  const rootEl = ref<HTMLElement | null>(null);
  const panelEl = ref<HTMLElement | null>(null);
  const previewKey = ref<string | null>(null);
  const panelTop = ref(0);
  let resetTimer: number | undefined;

  const activeKey = computed(() => {
    const activeNav = route.meta.activeNav;
    if (typeof activeNav === 'string') return findEntryKeyByRoute(NAV_ENTRIES, activeNav);
    const name = route.name;
    if (typeof name !== 'string') return null;
    return findEntryKeyByRoute(NAV_ENTRIES, name);
  });

  const openEntry = computed<NavEntry | null>(() => {
    if (!previewKey.value) return null;
    return NAV_ENTRIES.find((entry) => entry.key === previewKey.value) ?? null;
  });

  function cancelReset() {
    if (resetTimer === undefined) return;
    window.clearTimeout(resetTimer);
    resetTimer = undefined;
  }

  function closePreview() {
    cancelReset();
    previewKey.value = null;
  }

  function scheduleClose() {
    cancelReset();
    resetTimer = window.setTimeout(() => {
      resetTimer = undefined;
      previewKey.value = null;
    }, RESET_DELAY);
  }

  function syncPanel() {
    const root = rootEl.value;
    const panel = panelEl.value;
    const key = previewKey.value;
    if (!root || !panel || !key) return;
    const row = root.querySelector<HTMLElement>(`[data-entry-key="${key}"]`);
    if (!row) return;
    const rootRect = root.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    const centered = rowRect.top - rootRect.top + rowRect.height / 2 - panel.offsetHeight / 2;
    const minTop = scale.layout.header + scale.layout.tabbar + PANEL_TOP_GAP;
    const maxTop = rootRect.height - panel.offsetHeight - PANEL_BOTTOM_MARGIN;
    panelTop.value = Math.max(minTop, Math.min(centered, maxTop));
  }

  function openPreview(key: string) {
    cancelReset();
    if (previewKey.value === key) return;
    previewKey.value = key;
    void nextTick(syncPanel);
  }

  function onFocusOut(event: FocusEvent) {
    const root = rootEl.value;
    if (!root) return;
    const next = event.relatedTarget;
    if (next instanceof Node && root.contains(next)) return;
    scheduleClose();
  }

  watch(
    () => route.fullPath,
    () => {
      if (previewKey.value) closePreview();
    },
  );

  onMounted(() => {
    window.addEventListener('resize', syncPanel);
  });

  onBeforeUnmount(() => {
    cancelReset();
    window.removeEventListener('resize', syncPanel);
  });

  return {
    rootEl,
    panelEl,
    activeKey,
    openEntry,
    panelTop,
    openPreview,
    scheduleClose,
    cancelReset,
    closePreview,
    onFocusOut,
    syncPanel,
  };
}
