import { computed, nextTick, onBeforeUnmount, ref, shallowRef, toRaw, watch, type Ref } from 'vue';
import { isBaselineValue } from './cell';
import type { ActiveCell } from './use-active-cell';
import type { SuggestConfig, EntryColumn } from '../core/column';

const SG_MAX_ITEMS = 100;
const DEFAULT_DEBOUNCE_MS = 200;
const DEFAULT_MIN_LENGTH = 1;

interface SuggestRequest<Row extends object> {
  cfg: SuggestConfig<unknown, Row>;
  keyword: string;
  row: Row;
  rowIndex: number;
  key: string;
}

export function useSuggest<Row extends object>(options: {
  columns: () => EntryColumn<Row>[];
  activeCell: Ref<ActiveCell<Row> | null>;
  activeInputEl: Ref<HTMLInputElement | null>;
  navColumnsOf: (row: Row) => EntryColumn<Row>[];
  setActive: (row: number, key: string) => void;
  moveNext: (rowIndex: number, key: string) => void;
  movePrev: (rowIndex: number, key: string) => void;
}) {
  const sgOpen = ref(false);
  const sgLoading = ref(false);
  const sgItems = shallowRef<unknown[]>([]);
  const sgHighlight = ref(0);
  const sgKeyword = ref('');
  const sgTruncated = ref(false);

  let sgTimer = 0;
  let sgReq: SuggestRequest<Row> | null = null;
  let sgSeq = 0;
  let sgPickOnArrive: 'forward' | 'back' | null = null;

  const activeSuggest = computed<SuggestConfig<unknown, Row> | null>(() => {
    const a = options.activeCell.value;
    if (!a) return null;
    return (options.columns().find((c) => c.key === a.key)?.suggest ?? null) as SuggestConfig<unknown, Row> | null;
  });

  function onCellInput(e: Event, row: Row, rowIndex: number, col: EntryColumn<Row>) {
    const cfg = col.suggest;
    if (!cfg || (e as InputEvent).isComposing) return;
    const keyword = (e.target as HTMLInputElement).value.trim();
    clearSuggestTimer();
    if (keyword.length < (cfg.minLength ?? DEFAULT_MIN_LENGTH)) {
      closeSuggest();
      return;
    }
    sgReq = { cfg: cfg as SuggestConfig<unknown, Row>, keyword, row, rowIndex, key: col.key as string };
    sgTimer = window.setTimeout(() => {
      sgTimer = 0;
      void runSearch();
    }, cfg.debounce ?? DEFAULT_DEBOUNCE_MS);
  }

  function clearSuggestTimer() {
    if (sgTimer) {
      clearTimeout(sgTimer);
      sgTimer = 0;
    }
  }

  function hasActivatableValue(col: EntryColumn<Row>, cfg: SuggestConfig<unknown, Row>, row: Row): string | null {
    const keyword = String(readCellOwn(row, col) ?? '').trim();
    if (keyword.length < (cfg.minLength ?? DEFAULT_MIN_LENGTH)) return null;
    if (!cfg.activateOnBaseline && isBaselineValue(col, keyword)) return null;
    return keyword;
  }

  function readCellOwn(row: Row, col: EntryColumn<Row>): unknown {
    return (row as Record<string, unknown>)[col.key as string];
  }

  function onCellClick(row: Row, ri: number, col: EntryColumn<Row>) {
    const cfg = col.suggest;
    if (!cfg) return;
    void nextTick(() => {
      if (sgOpen.value) return;
      const keyword = hasActivatableValue(col, cfg as SuggestConfig<unknown, Row>, row);
      if (keyword == null) return;
      clearSuggestTimer();
      sgReq = { cfg: cfg as SuggestConfig<unknown, Row>, keyword, row, rowIndex: ri, key: col.key as string };
      void runSearch();
    });
  }

  async function runSearch() {
    const req = sgReq;
    if (!req) return;
    const seq = ++sgSeq;
    sgLoading.value = true;
    openSuggest();
    let items: unknown[];
    try {
      items = await req.cfg.search(req.keyword, req.row, req.rowIndex);
    } catch {
      items = [];
    }
    if (seq !== sgSeq) return;
    const a = options.activeCell.value;
    if (!a || toRaw(a.rowObj) !== toRaw(req.row) || a.key !== req.key) return;
    sgLoading.value = false;
    sgTruncated.value = items.length > SG_MAX_ITEMS;
    sgItems.value = items.slice(0, SG_MAX_ITEMS);
    sgHighlight.value = req.cfg.noInitialHighlight ? -1 : 0;
    sgKeyword.value = req.keyword;
    if (sgPickOnArrive) {
      const reverse = sgPickOnArrive === 'back';
      sgPickOnArrive = null;
      if (items.length && !req.cfg.noInitialHighlight) {
        pickSuggest(0, reverse);
      } else {
        closeSuggest();
        if (reverse) options.movePrev(a.row, a.key);
        else options.moveNext(a.row, a.key);
      }
    }
  }

  function isSuggestBusy(): boolean {
    return sgOpen.value || sgLoading.value || sgTimer > 0;
  }

  function isSuggestEditing(): boolean {
    return isSuggestBusy() && activeSuggest.value?.openOnActivate !== true;
  }

  function onSuggestKeydown(e: KeyboardEvent): boolean {
    if (isSuggestBusy() && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      const n = sgItems.value.length;
      if (n) {
        const cur = sgHighlight.value;
        sgHighlight.value =
          cur < 0
            ? e.key === 'ArrowDown'
              ? 0
              : n - 1
            : (cur + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
      }
      return true;
    }
    if (e.key !== 'Enter' && e.key !== 'Tab') return false;
    const reverse = e.shiftKey && e.key === 'Tab';
    if (sgTimer || sgLoading.value) {
      e.preventDefault();
      sgPickOnArrive = reverse ? 'back' : 'forward';
      if (sgTimer) {
        clearSuggestTimer();
        void runSearch();
      }
      return true;
    }
    if (sgOpen.value && sgItems.value.length && sgHighlight.value >= 0) {
      e.preventDefault();
      pickSuggest(sgHighlight.value, reverse);
      return true;
    }
    if (sgOpen.value) closeSuggest();
    return false;
  }

  function pickSuggest(i: number, reverse = false) {
    const a = options.activeCell.value;
    const cfg = activeSuggest.value;
    const item = sgItems.value[i];
    if (!a || !cfg || item === undefined) return;
    a.restoreValue = undefined;
    closeSuggest();
    if (reverse) {
      options.movePrev(a.row, a.key);
      cfg.onPick(item, a.rowObj, a.row);
      return;
    }
    cfg.onPick(item, a.rowObj, a.row);
    const jump = cfg.pickJumpTo;
    if (jump && jump !== a.key && options.navColumnsOf(a.rowObj).some((c) => c.key === jump)) {
      options.setActive(a.row, jump);
      return;
    }
    options.moveNext(a.row, a.key);
  }

  function openSuggest() {
    if (sgOpen.value) return;
    sgOpen.value = true;
    window.addEventListener('scroll', onViewportScroll, { capture: true, passive: true });
  }

  function closeSuggest() {
    clearSuggestTimer();
    sgReq = null;
    sgPickOnArrive = null;
    sgSeq++;
    sgLoading.value = false;
    if (!sgOpen.value) return;
    sgOpen.value = false;
    sgItems.value = [];
    sgHighlight.value = -1;
    sgTruncated.value = false;
    window.removeEventListener('scroll', onViewportScroll, true);
  }

  function onViewportScroll(e: Event) {
    const t = e.target;
    if (t instanceof Element && t.closest('.pt-suggest')) return;
    closeSuggest();
  }

  watch(options.activeCell, (a) => {
    closeSuggest();
    if (!a) return;
    const col = options.columns().find((c) => c.key === a.key);
    const cfg = col?.suggest;
    if (!cfg?.openOnActivate) return;
    const keyword = hasActivatableValue(col!, cfg as SuggestConfig<unknown, Row>, a.rowObj);
    if (keyword == null) return;
    sgReq = { cfg: cfg as SuggestConfig<unknown, Row>, keyword, row: a.rowObj, rowIndex: a.row, key: col!.key as string };
    void runSearch();
  });

  onBeforeUnmount(() => {
    closeSuggest();
  });

  return {
    sgOpen,
    sgLoading,
    sgItems,
    sgHighlight,
    sgKeyword,
    sgTruncated,
    activeSuggest,
    onCellInput,
    onCellClick,
    onSuggestKeydown,
    isSuggestBusy,
    isSuggestEditing,
    pickSuggest,
    closeSuggest,
  };
}
