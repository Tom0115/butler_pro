import { computed, onBeforeUnmount, ref, shallowRef, watch, type Ref } from 'vue';
import { isBaselineValue } from './cell-value';
import type {
  EntryActiveCell,
  EntryColumn,
  EntrySuggestConfig,
} from './types';

const SG_MAX_ITEMS = 100;
const DEFAULT_DEBOUNCE_MS = 200;
const DEFAULT_MIN_LENGTH = 1;

interface SuggestRequest<Row extends object> {
  cfg: EntrySuggestConfig<unknown, Row>;
  keyword: string;
  rowKey: string;
  columnKey: string;
  row: Row;
}

export interface SuggestDeps<Row extends object> {
  activeCell: Ref<EntryActiveCell | null>;
  rowOf: (rowKey: string) => Row | undefined;
  columnOf: (key: string) => EntryColumn<Row> | undefined;
  moveNext: (current: EntryActiveCell) => void;
  movePrev: (current: EntryActiveCell) => void;
  jumpTo: (current: EntryActiveCell, key: string) => boolean;
}

export function useSuggest<Row extends object>(deps: SuggestDeps<Row>) {
  const sgOpen = ref(false);
  const sgLoading = ref(false);
  const sgItems = shallowRef<unknown[]>([]);
  const sgHighlight = ref(-1);
  const sgKeyword = ref('');
  const sgTruncated = ref(false);
  const sgScrollRequest = ref(0);

  let sgTimer = 0;
  let sgReq: SuggestRequest<Row> | null = null;
  let sgSeq = 0;
  let sgPickOnArrive: 'forward' | 'back' | null = null;

  const activeSuggest = computed<EntrySuggestConfig<unknown, Row> | null>(() => {
    const active = deps.activeCell.value;
    if (!active) return null;
    return deps.columnOf(active.key)?.suggest ?? null;
  });

  function clearTimer(): void {
    if (!sgTimer) return;
    clearTimeout(sgTimer);
    sgTimer = 0;
  }

  function isBusy(): boolean {
    return sgOpen.value || sgLoading.value || sgTimer !== 0;
  }

  function minLengthOf(cfg: EntrySuggestConfig<unknown, Row>): number {
    return cfg.minLength ?? DEFAULT_MIN_LENGTH;
  }

  function clearState(): void {
    sgLoading.value = false;
    sgOpen.value = false;
    sgItems.value = [];
    sgHighlight.value = -1;
    sgKeyword.value = '';
    sgTruncated.value = false;
  }

  function closeSuggest(): void {
    clearTimer();
    sgReq = null;
    sgPickOnArrive = null;
    sgSeq += 1;
    if (!sgOpen.value) {
      sgLoading.value = false;
      return;
    }
    clearState();
    window.removeEventListener('scroll', onViewportScroll, true);
  }

  function openSuggest(): void {
    if (sgOpen.value) return;
    sgOpen.value = true;
    window.addEventListener('scroll', onViewportScroll, { capture: true, passive: true });
  }

  function onViewportScroll(event: Event): void {
    const target = event.target;
    if (target instanceof Element && target.closest('.pt-suggest')) return;
    closeSuggest();
  }

  function scheduleSearch(keyword: string, immediate: boolean): void {
    const active = deps.activeCell.value;
    if (!active) return;
    const column = deps.columnOf(active.key);
    const cfg = column?.suggest;
    const row = deps.rowOf(active.rowKey);
    if (!column || !cfg || !row) return;
    clearTimer();
    const keywordText = keyword.trim();
    if (keywordText.length < minLengthOf(cfg)) {
      closeSuggest();
      return;
    }
    sgSeq += 1;
    sgReq = {
      cfg,
      keyword: keywordText,
      rowKey: active.rowKey,
      columnKey: column.key as string,
      row,
    };
    if (immediate) {
      void runSearch();
      return;
    }
    sgTimer = window.setTimeout(() => {
      sgTimer = 0;
      void runSearch();
    }, cfg.debounce ?? DEFAULT_DEBOUNCE_MS);
  }

  function onInput(keyword: string): void {
    scheduleSearch(keyword, false);
  }

  function onHover(index: number): void {
    if (!sgOpen.value) return;
    if (index < 0 || index >= sgItems.value.length) return;
    sgHighlight.value = index;
  }

  function activateWithKeyword(keyword: string, pointer: boolean): void {
    const cfg = activeSuggest.value;
    const active = deps.activeCell.value;
    if (!cfg || !active) return;
    if (isBusy()) return;
    if (!pointer && cfg.openOnActivate !== true) return;
    const column = deps.columnOf(active.key);
    if (column && column.emptyDefault != null && isBaselineValue(column, keyword.trim())) {
      return;
    }
    scheduleSearch(keyword, true);
  }

  async function runSearch(): Promise<void> {
    const req = sgReq;
    if (!req) return;
    const seq = ++sgSeq;
    sgLoading.value = true;
    openSuggest();
    let items: unknown[];
    try {
      items = await req.cfg.search(req.keyword, {
        row: req.row,
        rowKey: req.rowKey,
        columnKey: req.columnKey,
      });
    } catch {
      items = [];
    }
    if (seq !== sgSeq) return;
    const active = deps.activeCell.value;
    if (!active || active.rowKey !== req.rowKey || active.key !== req.columnKey) return;
    if (!deps.rowOf(req.rowKey)) return;
    sgLoading.value = false;
    sgTruncated.value = items.length > SG_MAX_ITEMS;
    sgItems.value = items.slice(0, SG_MAX_ITEMS);
    sgHighlight.value = items.length > 0 && req.cfg.noInitialHighlight !== true ? 0 : -1;
    sgKeyword.value = req.keyword;
    const pending = sgPickOnArrive;
    if (!pending) {
      sgScrollRequest.value += 1;
      return;
    }
    sgPickOnArrive = null;
    const reverse = pending === 'back';
    if (items.length > 0 && req.cfg.noInitialHighlight !== true) {
      pickSuggest(0, reverse);
      return;
    }
    closeSuggest();
    if (reverse) deps.movePrev(active);
    else deps.moveNext(active);
  }

  function onKeydown(event: KeyboardEvent): boolean {
    if (isBusy() && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      const total = sgItems.value.length;
      if (total > 0) {
        const previous = sgHighlight.value;
        const current = previous;
        if (current < 0) {
          sgHighlight.value = event.key === 'ArrowDown' ? 0 : total - 1;
        } else {
          sgHighlight.value =
            (current + (event.key === 'ArrowDown' ? 1 : total - 1)) % total;
        }
        if (sgHighlight.value !== previous) sgScrollRequest.value += 1;
      }
      return true;
    }
    if (event.key !== 'Enter' && event.key !== 'Tab') return false;
    const reverse = event.shiftKey && event.key === 'Tab';
    if (sgTimer !== 0 || sgLoading.value) {
      event.preventDefault();
      sgPickOnArrive = reverse ? 'back' : 'forward';
      if (sgTimer !== 0) {
        clearTimer();
        void runSearch();
      }
      return true;
    }
    if (sgOpen.value && sgItems.value.length > 0 && sgHighlight.value >= 0) {
      event.preventDefault();
      pickSuggest(sgHighlight.value, reverse);
      return true;
    }
    if (sgOpen.value) {
      closeSuggest();
      return false;
    }
    return false;
  }

  function pickSuggest(index: number, reverse = false): void {
    const active = deps.activeCell.value;
    const cfg = activeSuggest.value;
    const item = sgItems.value[index];
    if (!active || !cfg || item === undefined) return;
    const row = deps.rowOf(active.rowKey);
    if (!row) return;
    const context = {
      row,
      rowKey: active.rowKey,
      columnKey: active.key,
    };
    closeSuggest();
    if (reverse) {
      deps.movePrev(active);
      cfg.onPick(item, context);
      return;
    }
    cfg.onPick(item, context);
    const jump = cfg.pickJumpTo;
    if (jump && jump !== active.key && deps.jumpTo(active, jump)) return;
    deps.moveNext(active);
  }

  watch(deps.activeCell, () => {
    closeSuggest();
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
    sgScrollRequest,
    activeSuggest,
    onInput,
    onHover,
    activateWithKeyword,
    onKeydown,
    pickSuggest,
    closeSuggest,
    isBusy,
  };
}
