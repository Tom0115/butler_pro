import { computed, onBeforeUnmount, ref, shallowRef, watch, type Ref } from 'vue';
import { isBaselineValue } from './cell-value';
import { resolveSuggestItemKey } from './suggest-columns';
import { resolveSuggestModeConfig } from './types';
import type {
  EntryActiveCell,
  EntryColumn,
  EntrySuggestConfig,
  EntrySuggestPickContext,
  EntrySuggestSelectionMode,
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
  applyPickMany: (
    cfg: Extract<EntrySuggestConfig<unknown, Row>, { selectionMode: 'multiple' | 'both' }>,
    items: unknown[],
    context: EntrySuggestPickContext<Row>,
  ) => void;
}

export function useSuggest<Row extends object>(deps: SuggestDeps<Row>) {
  const sgOpen = ref(false);
  const sgLoading = ref(false);
  const sgItems = shallowRef<unknown[]>([]);
  const sgHighlight = ref(-1);
  const sgKeyword = ref('');
  const sgTruncated = ref(false);
  const sgScrollRequest = ref(0);
  const sgSelectedKeys = ref<string[]>([]);
  const sgMode = ref<EntrySuggestSelectionMode>('single');

  let sgTimer = 0;
  let sgReq: SuggestRequest<Row> | null = null;
  let sgSeq = 0;
  let sgPickOnArrive: 'forward' | 'back' | null = null;

  const activeSuggest = computed<EntrySuggestConfig<unknown, Row> | null>(() => {
    const active = deps.activeCell.value;
    if (!active) return null;
    return deps.columnOf(active.key)?.suggest ?? null;
  });

  const lastSuggest = shallowRef<EntrySuggestConfig<unknown, Row> | null>(null);

  watch(
    activeSuggest,
    (cfg) => {
      if (cfg) lastSuggest.value = cfg;
    },
    { immediate: true, flush: 'sync' },
  );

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
    sgSelectedKeys.value = [];
    sgMode.value = 'single';
  }

  function closeSuggest(): void {
    clearTimer();
    sgReq = null;
    sgPickOnArrive = null;
    sgSeq += 1;
    sgSelectedKeys.value = [];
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
    const wasOpen = sgOpen.value;
    if (!wasOpen) sgMode.value = resolveSuggestModeConfig(cfg).defaultMode;
    sgSelectedKeys.value = [];
    sgItems.value = [];
    sgHighlight.value = -1;
    sgKeyword.value = keywordText;
    sgTruncated.value = false;
    sgLoading.value = true;
    openSuggest();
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

  function itemKeyOf(
    cfg: EntrySuggestConfig<unknown, Row> | null,
    item: unknown,
    index: number,
  ): string {
    return resolveSuggestItemKey(cfg?.itemKey, item, index);
  }

  function setSelectedKeys(keys: readonly string[]): void {
    const cfg = activeSuggest.value;
    const valid = new Set(
      sgItems.value.map((item, index) => itemKeyOf(cfg, item, index)),
    );
    const seen = new Set<string>();
    const next: string[] = [];
    for (const raw of keys) {
      const key = String(raw);
      if (!valid.has(key) || seen.has(key)) continue;
      seen.add(key);
      next.push(key);
    }
    sgSelectedKeys.value = next;
  }

  function onSelectedKeysChange(keys: readonly string[]): void {
    setSelectedKeys(keys);
  }

  function setMode(mode: EntrySuggestSelectionMode): void {
    const cfg = activeSuggest.value;
    if (!sgOpen.value || !cfg) return;
    const modes = resolveSuggestModeConfig(cfg);
    if (mode === 'multiple' && !modes.multiple) return;
    if (mode === 'single' && !modes.single) return;
    if (sgMode.value === mode) return;
    sgMode.value = mode;
    sgSelectedKeys.value = [];
    sgPickOnArrive = null;
  }

  function toggleSelectedKey(key: string): void {
    if (!sgOpen.value || sgMode.value !== 'multiple') return;
    const target = String(key);
    if (sgSelectedKeys.value.includes(target)) {
      setSelectedKeys(sgSelectedKeys.value.filter((candidate) => candidate !== target));
      return;
    }
    setSelectedKeys([...sgSelectedKeys.value, target]);
  }

  function toggleHighlightedSelection(): void {
    if (!sgOpen.value || sgLoading.value || sgMode.value !== 'multiple') return;
    const index = sgHighlight.value;
    if (index < 0 || index >= sgItems.value.length) return;
    const key = itemKeyOf(activeSuggest.value, sgItems.value[index], index);
    toggleSelectedKey(key);
  }

  function selectedItems(): unknown[] {
    if (sgSelectedKeys.value.length === 0) return [];
    const cfg = activeSuggest.value;
    const selected = new Set(sgSelectedKeys.value);
    const seen = new Set<string>();
    const items: unknown[] = [];
    sgItems.value.forEach((item, index) => {
      const key = itemKeyOf(cfg, item, index);
      if (!selected.has(key) || seen.has(key)) return;
      seen.add(key);
      items.push(item);
    });
    return items;
  }

  function confirmMulti(): boolean {
    const active = deps.activeCell.value;
    const cfg = activeSuggest.value;
    if (!sgOpen.value || !active || !cfg || sgMode.value !== 'multiple') return false;
    if (cfg.selectionMode !== 'multiple' && cfg.selectionMode !== 'both') return false;
    if (sgLoading.value) return false;
    const items = selectedItems();
    if (items.length === 0) return false;
    const row = deps.rowOf(active.rowKey);
    if (!row) return false;
    const context = {
      row,
      rowKey: active.rowKey,
      columnKey: active.key,
    };
    closeSuggest();
    deps.applyPickMany(cfg, items, context);
    return true;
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
      const outcome = req.cfg.search(req.keyword, {
        row: req.row,
        rowKey: req.rowKey,
        columnKey: req.columnKey,
      });
      const thenable =
        outcome != null &&
        typeof (outcome as PromiseLike<unknown>).then === 'function';
      items = thenable
        ? await (outcome as PromiseLike<unknown[]>)
        : (outcome as unknown[]);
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
    sgSelectedKeys.value = [];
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
    const multiple = sgMode.value === 'multiple';
    if (
      multiple &&
      sgOpen.value &&
      (event.ctrlKey || event.metaKey) &&
      (event.key === ' ' || event.code === 'Space')
    ) {
      event.preventDefault();
      if (!sgLoading.value) toggleHighlightedSelection();
      return true;
    }
    if (
      multiple &&
      (event.key === 'Enter' || event.key === 'Tab') &&
      (sgTimer !== 0 || sgLoading.value || sgOpen.value)
    ) {
      event.preventDefault();
      if (sgTimer !== 0) {
        clearTimer();
        void runSearch();
        return true;
      }
      if (sgLoading.value) return true;
      confirmMulti();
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
    if (sgMode.value === 'multiple') return;
    if (cfg.selectionMode === 'multiple' || typeof cfg.onPick !== 'function') return;
    const row = deps.rowOf(active.rowKey);
    if (!row) return;
    const context = {
      row,
      rowKey: active.rowKey,
      columnKey: active.key,
    };
    const onPick = cfg.onPick;
    const jump = cfg.pickJumpTo;
    closeSuggest();
    if (reverse) {
      deps.movePrev(active);
      onPick(item, context);
      return;
    }
    onPick(item, context);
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
    sgSelectedKeys,
    sgMode,
    activeSuggest,
    lastSuggest,
    setMode,
    onInput,
    onHover,
    onSelectedKeysChange,
    toggleSelectedKey,
    toggleHighlightedSelection,
    confirmMulti,
    activateWithKeyword,
    onKeydown,
    pickSuggest,
    closeSuggest,
    isBusy,
  };
}
