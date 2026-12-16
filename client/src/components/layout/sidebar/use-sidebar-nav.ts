import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { NAV_ENTRIES } from '@/app/nav-registry';
import type { NavEntryPanel } from '@/app/nav-types';
import { scale } from '@/styles/tokens';

const RESET_DELAY = 140;
const PANEL_TOP_GAP = 8;
const PANEL_BOTTOM_MARGIN = 12;

export function useSidebarNav() {
  const route = useRoute();
  const rootEl = ref<HTMLElement | null>(null);
  const panelEl = ref<HTMLElement | null>(null);
  const hoverKey = ref<string | null>(null);
  const panelTop = ref(0);
  let resetTimer: number | undefined;

  const panelEntry = computed<NavEntryPanel | null>(() => {
    if (!hoverKey.value) return null;
    const entry = NAV_ENTRIES.find((item) => item.key === hoverKey.value);
    return entry && entry.kind !== 'direct' ? entry : null;
  });

  function cancelReset() {
    if (resetTimer === undefined) return;
    window.clearTimeout(resetTimer);
    resetTimer = undefined;
  }

  function closePreview() {
    cancelReset();
    hoverKey.value = null;
  }

  function scheduleClose() {
    cancelReset();
    resetTimer = window.setTimeout(() => {
      resetTimer = undefined;
      hoverKey.value = null;
    }, RESET_DELAY);
  }

  function syncPanel() {
    const root = rootEl.value;
    const panel = panelEl.value;
    const key = panelEntry.value?.key;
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
    if (hoverKey.value === key) return;
    hoverKey.value = key;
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
      if (hoverKey.value) closePreview();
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
    hoverKey,
    panelEntry,
    panelTop,
    openPreview,
    scheduleClose,
    cancelReset,
    closePreview,
    onFocusOut,
    syncPanel,
  };
}
