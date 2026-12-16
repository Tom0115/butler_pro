import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { NAV_ENTRIES } from '@/app/nav-registry';
import type { NavEntryPanel } from '@/app/nav-types';
import { scale } from '@/styles/tokens';

const RESET_DELAY = Number.parseFloat(scale.motion.sidebarPanelClose);
const SWITCH_DELAY = Number.parseFloat(scale.motion.sidebarPanelSwitch);
const PANEL_MARGIN = scale.layout.sidebarPanelMargin;

export function useSidebarNav() {
  const route = useRoute();
  const rootEl = ref<HTMLElement | null>(null);
  const panelEl = ref<HTMLElement | null>(null);
  const hoverKey = ref<string | null>(null);
  const panelTop = ref(0);
  let resetTimer: number | undefined;
  let switchTimer: number | undefined;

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

  function cancelSwitch() {
    if (switchTimer === undefined) return;
    window.clearTimeout(switchTimer);
    switchTimer = undefined;
  }

  function closePreview() {
    cancelReset();
    cancelSwitch();
    hoverKey.value = null;
  }

  function scheduleClose() {
    cancelReset();
    cancelSwitch();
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
    const maxTop = rootRect.height - panel.offsetHeight - PANEL_MARGIN;
    panelTop.value = Math.max(PANEL_MARGIN, Math.min(centered, maxTop));
  }

  function activatePreview(key: string) {
    cancelReset();
    cancelSwitch();
    if (hoverKey.value === key) return;
    hoverKey.value = key;
    void nextTick(syncPanel);
  }

  function openPreviewImmediate(key: string) {
    activatePreview(key);
  }

  function onRailPreview(key: string) {
    cancelReset();
    if (hoverKey.value === key) {
      cancelSwitch();
      return;
    }
    if (hoverKey.value === null) {
      activatePreview(key);
      return;
    }
    cancelSwitch();
    switchTimer = window.setTimeout(() => {
      switchTimer = undefined;
      activatePreview(key);
    }, SWITCH_DELAY);
  }

  function onPanelEnter() {
    cancelReset();
    cancelSwitch();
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
    cancelSwitch();
    window.removeEventListener('resize', syncPanel);
  });

  return {
    rootEl,
    panelEl,
    hoverKey,
    panelEntry,
    panelTop,
    onRailPreview,
    openPreviewImmediate,
    onPanelEnter,
    scheduleClose,
    closePreview,
    onFocusOut,
    syncPanel,
  };
}
