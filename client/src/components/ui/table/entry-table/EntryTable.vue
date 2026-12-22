<script setup lang="ts" generic="Line extends object">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
  type CSSProperties,
} from 'vue';
import { useEventListener, useResizeObserver } from '@vueuse/core';
import AppIcon from '@/components/ui/app-icon/AppIcon.vue';
import {
  clampColumnWidth,
  flexDeclarationIssue,
  isFlexColumn,
  resolveGridBorders,
  resolveTableLayout,
} from '../data-table/columns';
import { snappedLineWidth } from '../data-table/resize';
import { tableThemeVars } from '../data-table/theme';
import { useColumnResize } from '../data-table/use-column-resize';
import TableScrollbars from '../shared/TableScrollbars.vue';
import TableSummaryBar from '../shared/TableSummaryBar.vue';
import { cssSize } from '../shared/css-size';
import SuggestLayer from './SuggestLayer.vue';
import {
  applyEditorInput,
  cancelEditor,
  commitEditor,
  editorCompositionEnd,
  editorCompositionStart,
  openEditor,
  type EditorMode,
  type EditorSession,
} from './editor-state';
import {
  cellText,
  displayTitle,
  isColumnEditable,
  isLockedCell,
  isReplaceMode,
  isRowBlank,
  isZeroValue,
  rawCellText,
  warnBelowText,
} from './cell-value';
import { buildErrorMap, dismissError, errorOf } from './errors';
import {
  firstEditableColumn,
  horizontalCell,
  nextCell,
  prevCell,
  resolveKeyAction,
  verticalCell,
  type NavTable,
} from './navigation';
import { useSuggest } from './use-suggest';
import {
  clearEntryWidthState,
  emptyEntryWidthState,
  loadEntryWidthState,
  resolveStorage,
  sanitizeEntryWidthState,
  saveEntryWidthState,
} from './width-storage';
import type { EntryActiveCell, EntryCellError, EntryColumn, EntryRowKey, EntrySuggestPickFocus } from './types';
import type { EntryTableInstance } from './instance';
import type { TableLayoutItem } from '../data-table/types';
import type { TableSummarySegment } from '../shared/summary-types';

defineOptions({ name: 'EntryTable' });

const ENTRY_INDEX_WIDTH = 56;

interface RowEntry {
  row: Line;
  index: number;
  key: string;
}

type FinishReason = 'commit' | 'cancel' | 'discard';

const props = withDefaults(
  defineProps<{
    rows: readonly Line[];
    columns: readonly EntryColumn<Line>[];
    rowKey?: EntryRowKey<Line>;
    caption?: string;
    persistenceKey?: string;
    cellErrors?: readonly EntryCellError[];
    summary?: TableSummarySegment[];
    summaryLabel?: string;
    summaryNote?: string;
    height?: 'auto' | 'fill';
    maxHeight?: number | string;
    readOnly?: boolean;
  }>(),
  {
    rowKey: undefined,
    caption: '明细',
    persistenceKey: undefined,
    cellErrors: undefined,
    summary: undefined,
    summaryLabel: '合计',
    summaryNote: undefined,
    height: 'auto',
    maxHeight: undefined,
    readOnly: false,
  },
);

const emit = defineEmits<{
  cellChange: [
    info: {
      rowKey: string;
      key: string;
      value: string;
      source: 'input' | 'commit' | 'cancel';
    },
  ];
  activeCellChange: [cell: EntryActiveCell | null];
  insertRow: [info: { afterRowKey: string }];
  deleteRow: [info: { rowKey: string }];
  copyRowAbove: [info: { rowKey: string }];
}>();

defineSlots<{
  [name: string]: (props: { row: Line; index: number; rowKey: string }) => unknown;
}>();

const rootEl = ref<HTMLElement | null>(null);
const wrapEl = ref<HTMLDivElement | null>(null);
const tableEl = ref<HTMLTableElement | null>(null);
const vScrollbarsRef = ref<InstanceType<typeof TableScrollbars> | null>(null);
const hScrollbarsRef = ref<InstanceType<typeof TableScrollbars> | null>(null);

const scrolledX = ref(false);
const atEndX = ref(true);
const availableWidth = ref<number | null>(null);
const dpr = ref(typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1);

const activeCell = ref<EntryActiveCell | null>(null);
const editor = shallowRef<EditorSession<Line> | null>(null);
const anchorEl = ref<HTMLInputElement | null>(null);
let editorToken = 0;

let warnedMissingKey = false;
const reportedDuplicateKeys = new Set<string>();

function rowKeyOf(row: Line, index: number): string {
  const selector = props.rowKey;
  const raw =
    typeof selector === 'function'
      ? selector(row)
      : selector != null
        ? (row as Record<string, unknown>)[selector]
        : (row as Record<string, unknown>).key;
  if (raw == null || raw === '') {
    if (!import.meta.env?.DEV || warnedMissingKey) return String(index);
    warnedMissingKey = true;
    console.error('[entry-table] rowKey 缺失或为空，已退回行下标作为 key');
    return String(index);
  }
  return String(raw);
}

const rowEntries = computed<RowEntry[]>(() =>
  props.rows.map((row, index) => ({
    row,
    index,
    key: rowKeyOf(row, index),
  })),
);

const rowKeys = computed(() => rowEntries.value.map((entry) => entry.key));

const columnByKey = computed(
  () => new Map(props.columns.map((column) => [String(column.key), column] as const)),
);

watch(
  () => props.columns.map((column) => String(column.key)),
  (keys) => {
    if (!import.meta.env?.DEV) return;
    const seen = new Set<string>();
    for (const key of keys) {
      if (seen.has(key) && !reportedDuplicateKeys.has(key)) {
        reportedDuplicateKeys.add(key);
        console.error(`[entry-table] 列 key 重复：${key}`);
      }
      seen.add(key);
    }
  },
  { immediate: true },
);

const reportedFlexIssues = new Set<string>();

watch(
  () => props.columns,
  (columns) => {
    if (!import.meta.env?.DEV) return;
    for (const column of columns) {
      const issue = flexDeclarationIssue(column);
      if (!issue) continue;
      const key = String(column.key);
      const signature = `${key}:${issue}`;
      if (reportedFlexIssues.has(signature)) continue;
      reportedFlexIssues.add(signature);
      if (issue === 'invalid') {
        console.error(
          `[entry-table] 列 "${key}" 的 flex 必须为大于 0 的有限数字，已按普通列处理`,
        );
      } else if (issue === 'width-conflict') {
        console.error(
          `[entry-table] 列 "${key}" 同时声明 flex 与 width，已按 width 固定列处理并忽略 flex`,
        );
      } else {
        console.error(
          `[entry-table] 列 "${key}" 同时声明 flex 与 fixed，已按固定列处理并忽略 flex`,
        );
      }
    }
  },
  { immediate: true },
);

const storage = resolveStorage();
const initialState = props.persistenceKey
  ? sanitizeEntryWidthState(
      loadEntryWidthState(storage, props.persistenceKey),
      props.columns,
    )
  : emptyEntryWidthState();
const persistedWidths = ref<Record<string, number>>(initialState.widths);
const flexOverrides = ref<Record<string, number>>(initialState.flexOverrides);

function persistWidths(): void {
  if (!props.persistenceKey) return;
  saveEntryWidthState(
    storage,
    props.persistenceKey,
    sanitizeEntryWidthState(
      { widths: persistedWidths.value, flexOverrides: flexOverrides.value },
      props.columns,
    ),
  );
}

function setWidth(key: string, width: number): void {
  const column = columnByKey.value.get(key);
  persistedWidths.value = {
    ...persistedWidths.value,
    [key]: clampColumnWidth(width, column?.minWidth),
  };
  persistWidths();
}

function resetWidth(key: string): void {
  if (!(key in persistedWidths.value)) return;
  const next = { ...persistedWidths.value };
  delete next[key];
  persistedWidths.value = next;
  persistWidths();
}

function setFlexOverride(key: string, width: number): void {
  const column = columnByKey.value.get(key);
  flexOverrides.value = {
    ...flexOverrides.value,
    [key]: clampColumnWidth(width, column?.minWidth),
  };
  persistWidths();
}

function resetFlexOverride(key: string): void {
  if (!(key in flexOverrides.value)) return;
  const next = { ...flexOverrides.value };
  delete next[key];
  flexOverrides.value = next;
  persistWidths();
}

const resize = useColumnResize<Line>({
  onCommit: (key, width) => {
    const column = columnByKey.value.get(key);
    if (column && isFlexColumn(column)) setFlexOverride(key, width);
    else setWidth(key, width);
  },
  onReset: (key) => {
    const column = columnByKey.value.get(key);
    if (column && isFlexColumn(column)) resetFlexOverride(key);
    else resetWidth(key);
  },
});

watch(
  () =>
    props.columns
      .map((column) => `${String(column.key)}:${isFlexColumn(column) ? 1 : 0}`)
      .join('\u0000'),
  () => {
    let nextWidths: Record<string, number> = persistedWidths.value;
    let nextOverrides: Record<string, number> = flexOverrides.value;
    let changed = false;
    for (const column of props.columns) {
      const key = String(column.key);
      if (isFlexColumn(column)) {
        if (key in nextWidths) {
          if (nextWidths === persistedWidths.value) nextWidths = { ...persistedWidths.value };
          delete nextWidths[key];
          changed = true;
        }
      } else if (key in nextOverrides) {
        if (nextOverrides === flexOverrides.value) nextOverrides = { ...flexOverrides.value };
        delete nextOverrides[key];
        changed = true;
      }
    }
    if (!changed) return;
    persistedWidths.value = nextWidths;
    flexOverrides.value = nextOverrides;
    persistWidths();
  },
);

const layout = computed(() =>
  resolveTableLayout<Line>({
    columns: props.columns,
    widths: persistedWidths.value,
    flexOverrides: flexOverrides.value,
    preview: resize.preview.value,
    availableWidth: availableWidth.value,
    visibility: {},
    selectable: false,
    showIndex: true,
    indexWidth: ENTRY_INDEX_WIDTH,
  }),
);

const gridSides = computed(() => resolveGridBorders(layout.value.items));

function gridClasses(itemIndex: number): Record<string, boolean> {
  const side = gridSides.value[itemIndex];
  if (side === 'left') return { 'is-grid-left': true };
  if (side === 'right') return { 'is-grid-right': true };
  return {};
}

const displayColumns = computed<EntryColumn<Line>[]>(() =>
  layout.value.dataColumns
    .map((item) => columnByKey.value.get(item.key))
    .filter((column): column is EntryColumn<Line> => column != null),
);

const displayKeySig = computed(() =>
  displayColumns.value.map((column) => String(column.key)).join('\u0000'),
);

const navTable = computed<NavTable<Line>>(() => ({
  rows: props.rows,
  rowKeys: rowKeys.value,
  columns: displayColumns.value,
}));

const errorMap = computed(() => buildErrorMap(props.cellErrors));
const dismissed = ref<Set<string>>(new Set());

watch(
  () => props.cellErrors,
  () => {
    dismissed.value = new Set();
  },
);

function errorFor(rowKey: string, key: string): string | undefined {
  return errorOf(errorMap.value, dismissed.value, rowKey, key);
}

function markDismissed(rowKey: string, key: string): void {
  dismissed.value = dismissError(dismissed.value, rowKey, key);
}

function entryByKey(rowKey: string): RowEntry | undefined {
  return rowEntries.value.find((entry) => entry.key === rowKey);
}

function columnOf(key: string): EntryColumn<Line> | undefined {
  return columnByKey.value.get(key);
}

function isCellEditable(row: Line, column: EntryColumn<Line>): boolean {
  return !props.readOnly && isColumnEditable(row, column);
}

function isActiveCell(rowKey: string, key: string): boolean {
  const active = activeCell.value;
  return active !== null && active.rowKey === rowKey && active.key === key;
}

function emitCellValue(
  session: EditorSession<Line>,
  value: string,
  source: 'input' | 'commit' | 'cancel',
): void {
  if (source !== 'cancel') markDismissed(session.rowKey, session.columnKey);
  emit('cellChange', {
    rowKey: session.rowKey,
    key: session.columnKey,
    value,
    source,
  });
}

function finishCurrent(reason: FinishReason): void {
  const session = editor.value;
  if (!session) return;
  cancelPickFocus();
  suggest.closeSuggest();
  editor.value = null;
  anchorEl.value = null;
  if (reason === 'discard') return;
  const result =
    reason === 'commit' ? commitEditor(session) : cancelEditor(session);
  if (result.value == null) return;
  const entry = entryByKey(session.rowKey);
  if (!entry) return;
  const current = rawCellText(entry.row, session.columnKey);
  if (current === result.value) return;
  emitCellValue(session, result.value, reason === 'commit' ? 'commit' : 'cancel');
}

function focusEditor(): void {
  const wrap = wrapEl.value;
  if (!wrap) return;
  const input = wrap.querySelector<HTMLInputElement>('input.pt-entry-input');
  anchorEl.value = input;
  if (!input) return;
  input.focus({ preventScroll: true });
  input.select();
}

function scrollActiveIntoView(): void {
  const active = activeCell.value;
  const wrap = wrapEl.value;
  if (!active || !wrap) return;
  const cells = wrap.querySelectorAll<HTMLTableCellElement>('td[data-entry-cell]');
  for (const cell of Array.from(cells)) {
    const tr = cell.closest<HTMLTableRowElement>('tr');
    if (tr?.dataset.rowKey === active.rowKey && cell.dataset.col === active.key) {
      cell.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      return;
    }
  }
}

let pickFocusSeq = 0;
let pendingPickFocus: { token: number; rowKey: string; columnKey: string } | null = null;

function cancelPickFocus(): void {
  pickFocusSeq += 1;
  pendingPickFocus = null;
}

function schedulePickFocus(target: EntrySuggestPickFocus | void): void {
  cancelPickFocus();
  if (!target) return;
  const rowKey = String(target.rowKey ?? '');
  const columnKey = String(target.columnKey ?? '');
  if (rowKey === '' || columnKey === '') return;
  const token = pickFocusSeq;
  pendingPickFocus = { token, rowKey, columnKey };
  void nextTick(() => {
    const pending = pendingPickFocus;
    if (!pending || pending.token !== token) return;
    pendingPickFocus = null;
    if (props.readOnly) return;
    if (activeCell.value || editor.value) return;
    const entry = entryByKey(rowKey);
    const column = columnOf(columnKey);
    if (!entry || !column) return;
    if (!displayColumns.value.some((candidate) => String(candidate.key) === columnKey)) return;
    if (!isCellEditable(entry.row, column)) return;
    activateCell(rowKey, columnKey, 'keyboard', { suppressSuggest: true });
  });
}

function deactivate(reason: FinishReason = 'commit'): void {
  cancelPickFocus();
  finishCurrent(reason);
  if (!activeCell.value) return;
  activeCell.value = null;
  emit('activeCellChange', null);
}

function activateCell(
  rowKey: string,
  columnKey: string,
  source: 'pointer' | 'keyboard' | 'api' = 'api',
  options?: { suppressSuggest?: boolean },
): void {
  cancelPickFocus();
  if (props.readOnly) return;
  const entry = entryByKey(rowKey);
  const column = columnOf(columnKey);
  if (!entry || !column) return;
  if (!isCellEditable(entry.row, column)) return;
  if (isActiveCell(rowKey, columnKey) && editor.value) {
    focusEditor();
    return;
  }
  finishCurrent('commit');
  activeCell.value = { rowKey, key: columnKey };
  editorToken += 1;
  const mode: EditorMode = isReplaceMode(entry.row, column) ? 'replace' : 'edit';
  editor.value = openEditor({
    token: editorToken,
    row: entry.row,
    rowKey,
    column,
    mode,
  });
  emit('activeCellChange', { rowKey, key: columnKey });
  const token = editor.value.token;
  void nextTick(() => {
    if (editor.value?.token !== token) return;
    focusEditor();
    scrollActiveIntoView();
    if (editor.value?.token !== token) return;
    if (column.suggest && options?.suppressSuggest !== true) {
      suggest.activateWithKeyword(editor.value.draft, source === 'pointer');
    }
  });
}

const suggest = useSuggest<Line>({
  activeCell,
  rowOf: (rowKey) => entryByKey(rowKey)?.row,
  columnOf,
  moveNext: (current) => {
    finishCurrent('discard');
    const target = nextCell(navTable.value, current);
    if (target) activateCell(target.rowKey, target.key, 'keyboard');
  },
  movePrev: (current) => {
    finishCurrent('discard');
    const target = prevCell(navTable.value, current);
    if (target) activateCell(target.rowKey, target.key, 'keyboard');
  },
  jumpTo: (current, key) => {
    const entry = entryByKey(current.rowKey);
    const column = columnOf(key);
    if (!entry || !column) return false;
    if (!displayColumns.value.some((candidate) => String(candidate.key) === key)) return false;
    if (!isCellEditable(entry.row, column)) return false;
    finishCurrent('discard');
    activateCell(current.rowKey, key, 'keyboard');
    return true;
  },
  applyPickMany: (cfg, items, context) => {
    cancelPickFocus();
    const active = activeCell.value;
    if (active && active.rowKey === context.rowKey && active.key === context.columnKey) {
      deactivate('discard');
    }
    const focus = cfg.onPickMany(items, context);
    schedulePickFocus(focus);
  },
});

const pendingInsert = ref<{
  afterRowKey: string;
  beforeKeys: Set<string>;
  token: number;
} | null>(null);
let pendingInsertSeq = 0;

watch(
  [rowEntries, displayKeySig],
  () => {
    const pending = pendingInsert.value;
    if (pending) {
      const entries = rowEntries.value;
      const anchorIndex = entries.findIndex((entry) => entry.key === pending.afterRowKey);
      if (anchorIndex >= 0) {
        const candidate = entries
          .slice(anchorIndex + 1)
          .find((entry) => !pending.beforeKeys.has(entry.key));
        if (candidate) {
          pendingInsert.value = null;
          const focusKey = firstEditableColumn(candidate.row, displayColumns.value);
          if (focusKey) activateCell(candidate.key, focusKey, 'keyboard');
        }
      }
    }
    const active = activeCell.value;
    if (!active) return;
    const entry = entryByKey(active.rowKey);
    const column = columnOf(active.key);
    if (
      !entry ||
      !column ||
      !displayColumns.value.some((candidate) => String(candidate.key) === active.key) ||
      !isCellEditable(entry.row, column)
    ) {
      deactivate('discard');
    }
  },
  { flush: 'post' },
);

watch(
  () => props.readOnly,
  (readOnly) => {
    if (readOnly) deactivate('commit');
  },
);

function requestInsertBelow(afterRowKey: string): void {
  if (props.readOnly) return;
  finishCurrent('commit');
  if (activeCell.value) {
    activeCell.value = null;
    emit('activeCellChange', null);
  }
  const beforeKeys = new Set(rowEntries.value.map((entry) => entry.key));
  const token = ++pendingInsertSeq;
  pendingInsert.value = { afterRowKey, beforeKeys, token };
  emit('insertRow', { afterRowKey });
  void nextTick()
    .then(() => nextTick())
    .then(() => {
      if (pendingInsert.value?.token === token) pendingInsert.value = null;
    });
}

function onDeleteRow(entry: RowEntry): void {
  if (props.readOnly) return;
  if (activeCell.value?.rowKey === entry.key) deactivate('discard');
  emit('deleteRow', { rowKey: entry.key });
}

function moveForward(append: boolean): void {
  const current = activeCell.value;
  if (!current) return;
  const target = nextCell(navTable.value, current);
  if (target) {
    activateCell(target.rowKey, target.key, 'keyboard');
    return;
  }
  if (append && !props.readOnly) requestInsertBelow(current.rowKey);
}

function moveBackward(): void {
  const current = activeCell.value;
  if (!current) return;
  const target = prevCell(navTable.value, current);
  if (target) activateCell(target.rowKey, target.key, 'keyboard');
}

function moveVertical(delta: 1 | -1): void {
  const current = activeCell.value;
  if (!current) return;
  const target = verticalCell(navTable.value, current, delta);
  if (target) activateCell(target.rowKey, target.key, 'keyboard');
}

function moveHorizontal(delta: 1 | -1): void {
  const current = activeCell.value;
  if (!current) return;
  const target = horizontalCell(navTable.value, current, delta);
  if (target) activateCell(target.rowKey, target.key, 'keyboard');
}

function handleCopyAbove(): void {
  const current = activeCell.value;
  if (!current || props.readOnly) return;
  const entry = entryByKey(current.rowKey);
  if (!entry) return;
  if (!isRowBlank(entry.row, displayColumns.value)) return;
  finishCurrent('commit');
  emit('copyRowAbove', { rowKey: current.rowKey });
  void nextTick(() => {
    if (
      activeCell.value?.rowKey === current.rowKey &&
      activeCell.value.key === current.key &&
      !editor.value
    ) {
      activateCell(current.rowKey, current.key, 'keyboard');
    }
  });
}

function processRawInput(input: HTMLInputElement, rawText: string): void {
  const session = editor.value;
  if (!session) return;
  const { session: nextSession, result } = applyEditorInput(session, rawText);
  if (result.draft !== rawText && input.value !== result.draft) {
    input.value = result.draft;
  }
  const changed = nextSession !== session;
  if (changed) editor.value = nextSession;
  if (changed && result.emit) {
    markDismissed(session.rowKey, session.columnKey);
    emit('cellChange', {
      rowKey: session.rowKey,
      key: session.columnKey,
      value: result.draft,
      source: 'input',
    });
  }
  if (changed && session.column.suggest) {
    suggest.onInput(result.draft);
  }
}

function editorMatches(event: Event): HTMLInputElement | null {
  const session = editor.value;
  if (!session) return null;
  const input = event.target as HTMLInputElement | null;
  if (!(input instanceof HTMLInputElement)) return null;
  if (Number(input.dataset.session) !== session.token) return null;
  return input;
}

function onEditorInput(event: Event): void {
  const session = editor.value;
  const input = editorMatches(event);
  if (!session || !input) return;
  if ((event as InputEvent).isComposing || session.composing) return;
  processRawInput(input, input.value);
}

function onCompositionStart(event: CompositionEvent): void {
  const input = editorMatches(event);
  const session = editor.value;
  if (!input || !session) return;
  editor.value = editorCompositionStart(session);
}

function onCompositionEnd(event: CompositionEvent): void {
  const input = editorMatches(event);
  const session = editor.value;
  if (!input || !session) return;
  const next = editorCompositionEnd(session);
  if (next !== session) editor.value = next;
  processRawInput(input, input.value);
}

function onEditorKeydown(event: KeyboardEvent): void {
  const session = editor.value;
  const input = editorMatches(event);
  if (!session || !input) return;
  if (event.isComposing || session.composing) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    if (suggest.sgOpen.value || suggest.isBusy()) {
      suggest.closeSuggest();
      return;
    }
    deactivate('cancel');
    return;
  }
  if (suggest.onKeydown(event)) return;
  const action = resolveKeyAction(
    {
      key: event.key,
      shiftKey: event.shiftKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      altKey: event.altKey,
    },
    {
      suggestOpen: suggest.sgOpen.value,
      suggestBusy: suggest.isBusy(),
      selectionStart: input.selectionStart ?? 0,
      selectionEnd: input.selectionEnd ?? 0,
      valueLength: input.value.length,
    },
  );
  switch (action.type) {
    case 'move-next':
      event.preventDefault();
      moveForward(action.append);
      break;
    case 'move-prev':
      event.preventDefault();
      moveBackward();
      break;
    case 'vertical':
      event.preventDefault();
      moveVertical(action.delta);
      break;
    case 'horizontal':
      event.preventDefault();
      moveHorizontal(action.delta);
      break;
    case 'copy-above':
      event.preventDefault();
      handleCopyAbove();
      break;
    default:
      break;
  }
}

function onEditorBlur(event: FocusEvent): void {
  const input = editorMatches(event);
  if (!input) return;
  const related = event.relatedTarget;
  if (related instanceof Element && related.closest('.pt-suggest')) return;
  deactivate('commit');
}

const INTERACTIVE_SELECTOR =
  'button, a, input, textarea, select, label, [role="button"], [contenteditable="true"]';

function isInteractiveTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(INTERACTIVE_SELECTOR) !== null;
}

function onCellPointerDown(
  event: PointerEvent,
  entry: RowEntry,
  item: TableLayoutItem<Line>,
): void {
  if (event.button !== 0) return;
  if (props.readOnly) return;
  if (item.kind !== 'data') return;
  if (isInteractiveTarget(event.target)) return;
  const column = columnOf(item.key);
  if (!column) return;
  if (!isCellEditable(entry.row, column)) return;
  if (isActiveCell(entry.key, item.key)) return;
  event.preventDefault();
  activateCell(entry.key, item.key, 'pointer');
}

function onDocPointerDown(event: PointerEvent): void {
  if (event.button !== 0) return;
  const active = activeCell.value;
  if (!active || !editor.value) return;
  const target = event.target;
  if (!(target instanceof Element)) {
    deactivate('commit');
    return;
  }
  if (target.closest('.pt-suggest') || target.closest('.pt-scrollbars')) return;
  if (target.closest('input.pt-entry-input')) return;
  const cell = target.closest<HTMLTableCellElement>('td[data-entry-cell]');
  if (cell) {
    if (cell.dataset.rowKey === active.rowKey && cell.dataset.col === active.key) return;
    if (cell.classList.contains('is-activatable') && !isInteractiveTarget(target)) return;
  }
  deactivate('commit');
}

function syncDocPointerListener(): void {
  if (typeof document === 'undefined') return;
  if (editor.value) document.addEventListener('pointerdown', onDocPointerDown, true);
  else document.removeEventListener('pointerdown', onDocPointerDown, true);
}

watch(() => editor.value !== null, syncDocPointerListener);

function refreshEdges(): void {
  const el = wrapEl.value;
  if (!el) return;
  scrolledX.value = el.scrollLeft > 0;
  atEndX.value = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1;
}

function updateDpr(): void {
  const next = window.devicePixelRatio || 1;
  if (next !== dpr.value) dpr.value = next;
}

function colOf(item: TableLayoutItem<Line>): EntryColumn<Line> {
  return columnByKey.value.get(item.key)!;
}

function alignClass(align: EntryColumn<Line>['align']): string | undefined {
  if (align === 'center') return 'ta-center';
  if (align === 'right') return 'ta-right';
  return undefined;
}

function pinClasses(
  item: TableLayoutItem<Line>,
  itemIndex: number,
): Record<string, boolean> {
  return {
    'is-pin-left': item.pin === 'left',
    'is-pin-right': item.pin === 'right',
    'is-pin-left-edge': itemIndex === layout.value.leftEdgeIndex,
    'is-pin-right-edge': itemIndex === layout.value.rightEdgeIndex,
  };
}

function stickyStyle(item: TableLayoutItem<Line>): Record<string, string> | undefined {
  if (item.offset == null) return undefined;
  const value = `${Math.round(item.offset)}px`;
  return item.pin === 'left' ? { left: value } : { right: value };
}

function slotOf(item: TableLayoutItem<Line>): string {
  return colOf(item).slot ?? '';
}

function cellStateClasses(
  entry: RowEntry,
  item: TableLayoutItem<Line>,
): Record<string, boolean> {
  const column = colOf(item);
  return {
    'is-active': isActiveCell(entry.key, item.key),
    'is-static': column.slot != null || column.editable === false,
    'is-locked': isLockedCell(entry.row, column),
    'is-activatable': isCellEditable(entry.row, column),
    'is-error': errorFor(entry.key, item.key) !== undefined,
    'is-slot': column.slot != null,
  };
}

function textOf(entry: RowEntry, item: TableLayoutItem<Line>): string {
  return cellText(entry.row, colOf(item));
}

function titleOf(entry: RowEntry, item: TableLayoutItem<Line>): string | undefined {
  const column = colOf(item);
  const error = errorFor(entry.key, item.key);
  if (error !== undefined) return error || undefined;
  const warning = warnBelowText(entry.row, column);
  if (warning) return warning;
  return displayTitle(entry.row, column);
}

function isWarnOf(entry: RowEntry, item: TableLayoutItem<Line>): boolean {
  const column = colOf(item);
  return isZeroValue(entry.row, column) || warnBelowText(entry.row, column) != null;
}

function isLockedOf(entry: RowEntry, item: TableLayoutItem<Line>): boolean {
  return isLockedCell(entry.row, colOf(item));
}

function placeholderOf(item: TableLayoutItem<Line>): string | undefined {
  const column = colOf(item);
  return column.placeholder ?? column.emptyDefault;
}

const rootStyle = computed<CSSProperties>(() => {
  const style: Record<string, string> = {
    ...tableThemeVars,
    '--pt-resize-line-width': `${snappedLineWidth(dpr.value)}px`,
    '--pt-entry-active-ring-width': `${snappedLineWidth(dpr.value, 1)}px`,
    '--pt-grid-line-width': `${snappedLineWidth(dpr.value, 1)}px`,
    '--pt-border-line-width': `${snappedLineWidth(dpr.value, 1)}px`,
    '--pt-idx-w': `${ENTRY_INDEX_WIDTH}px`,
  };
  return style as CSSProperties;
});

const wrapStyle = computed<CSSProperties | undefined>(() => {
  if (props.height !== 'auto' || props.maxHeight == null) return undefined;
  return { maxHeight: cssSize(props.maxHeight) };
});

function measureContainerWidth(): void {
  const el = wrapEl.value;
  if (!el) return;
  if (el.clientWidth > 0) availableWidth.value = el.clientWidth;
}

useEventListener(wrapEl, 'scroll', refreshEdges, { passive: true });
useEventListener(window, 'resize', updateDpr);
useResizeObserver(wrapEl, () => {
  refreshEdges();
  measureContainerWidth();
});
useResizeObserver(tableEl, refreshEdges);

function refreshScrollbars(): void {
  void nextTick(() => {
    vScrollbarsRef.value?.refresh();
    hScrollbarsRef.value?.refresh();
    void nextTick(() => {
      vScrollbarsRef.value?.refresh();
      hScrollbarsRef.value?.refresh();
    });
  });
}

watch(
  [
    () => rowEntries.value.length,
    () => layout.value.totalWidth,
    () => layout.value.items.length,
    () => props.maxHeight,
    () => props.height,
  ],
  refreshScrollbars,
  { flush: 'post' },
);

onMounted(() => {
  refreshEdges();
  measureContainerWidth();
  updateDpr();
  refreshScrollbars();
});

onBeforeUnmount(() => {
  cancelPickFocus();
  if (typeof document === 'undefined') return;
  document.removeEventListener('pointerdown', onDocPointerDown, true);
});

const exposed = {
  focusCell: (rowKey: string, key: string): void => {
    activateCell(rowKey, key, 'api');
  },
  clearActive: (): void => {
    deactivate('commit');
  },
  resetWidths: (): void => {
    if (
      Object.keys(persistedWidths.value).length === 0 &&
      Object.keys(flexOverrides.value).length === 0
    ) {
      return;
    }
    persistedWidths.value = {};
    flexOverrides.value = {};
    if (props.persistenceKey) clearEntryWidthState(storage, props.persistenceKey);
  },
} satisfies EntryTableInstance;

defineExpose(exposed);
</script>

<template>
  <div
    ref="rootEl"
    class="pt-root mode-entry is-grid-lines is-bordered"
    :class="{
      'is-auto': height !== 'fill',
      'is-fill': height === 'fill',
      'is-read-only': readOnly,
      'has-summary': summary != null,
      'is-scrolled-x': scrolledX,
      'is-scroll-end-x': atEndX,
    }"
    :style="rootStyle"
  >
    <div class="pt-body">
      <div class="pt-main">
        <div class="pt-viewport">
          <div
            ref="wrapEl"
            class="pt-wrap"
            :style="wrapStyle"
          >
            <table
              ref="tableEl"
              class="pt-table"
              :style="{ minWidth: `${layout.totalWidth}px` }"
            >
              <caption class="sr-only">
                {{ caption }}
              </caption>
              <colgroup>
                <template
                  v-for="item in layout.items"
                  :key="`col-${item.key}`"
                >
                  <col
                    v-if="item.kind === 'filler'"
                    class="pt-col-filler"
                  >
                  <col
                    v-else
                    :style="{ width: `${item.width}px` }"
                  >
                </template>
              </colgroup>
              <thead>
                <tr>
                  <template
                    v-for="(item, itemIndex) in layout.items"
                    :key="`head-${item.key}`"
                  >
                    <th
                      v-if="item.kind === 'index'"
                      class="pt-lead pt-idx"
                      :class="[pinClasses(item, itemIndex), gridClasses(itemIndex)]"
                      :style="stickyStyle(item)"
                      scope="col"
                    >
                      <div
                        v-if="$slots.lead"
                        class="pt-lead-slot"
                      >
                        <slot
                          name="lead"
                          :row="null as unknown as Line"
                          :index="-1"
                          :row-key="''"
                        />
                      </div>
                    </th>
                    <th
                      v-else-if="item.kind === 'filler'"
                      class="pt-filler"
                    />
                    <th
                      v-else
                      class="pt-th"
                      :data-col="String(item.key)"
                      :class="[
                        alignClass(item.align),
                        pinClasses(item, itemIndex),
                        gridClasses(itemIndex),
                      ]"
                      :style="stickyStyle(item)"
                      scope="col"
                    >
                      <div class="pt-th-comp">
                        <span
                          class="pt-th-label"
                          :title="item.title"
                        >{{ item.title }}</span>
                        <slot
                          v-if="$slots[`header-${item.key}`]"
                          :name="`header-${item.key}`"
                          :row="null as unknown as Line"
                          :index="-1"
                          :row-key="''"
                        />
                      </div>
                      <button
                        v-if="item.resizable"
                        type="button"
                        class="pt-resizer"
                        :class="{
                          'is-left': item.pin === 'right',
                          'is-resizing': resize.preview.value?.key === item.key,
                        }"
                        tabindex="-1"
                        @click.stop
                        @pointerdown.stop="resize.onResizeStart($event, item)"
                        @dblclick.stop="resize.onHandleDblclick($event, item)"
                      />
                    </th>
                  </template>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="entry in rowEntries"
                  :key="entry.key"
                  :data-row-key="entry.key"
                  :class="{ 'is-row-active': activeCell?.rowKey === entry.key }"
                >
                  <template
                    v-for="(item, itemIndex) in layout.items"
                    :key="`cell-${entry.key}-${item.key}`"
                  >
                    <td
                      v-if="item.kind === 'index'"
                      class="pt-lead pt-idx"
                      :class="[pinClasses(item, itemIndex), gridClasses(itemIndex)]"
                      :style="stickyStyle(item)"
                    >
                      <span class="pt-idx-num">{{ entry.index + 1 }}</span>
                      <span
                        v-if="!readOnly"
                        class="pt-row-ops"
                      >
                        <button
                          type="button"
                          class="pt-row-op is-add"
                          tabindex="-1"
                          title="在下方插入一行"
                          @click.stop="requestInsertBelow(entry.key)"
                        >
                          <app-icon
                            name="plus"
                            class="text-12"
                          />
                        </button>
                        <button
                          type="button"
                          class="pt-row-op is-del"
                          tabindex="-1"
                          title="删除本行"
                          @click.stop="onDeleteRow(entry)"
                        >
                          <app-icon
                            name="minus"
                            class="text-12"
                          />
                        </button>
                      </span>
                    </td>
                    <td
                      v-else-if="item.kind === 'filler'"
                      class="pt-filler"
                    />
                    <td
                      v-else
                      :data-entry-cell="1"
                      :data-row-key="entry.key"
                      :data-col="String(item.key)"
                      class="pt-cell"
                      :class="[
                        alignClass(item.align),
                        pinClasses(item, itemIndex),
                        gridClasses(itemIndex),
                        cellStateClasses(entry, item),
                      ]"
                      :style="stickyStyle(item)"
                      @pointerdown="onCellPointerDown($event, entry, item)"
                    >
                      <div class="pt-cell-inner">
                        <slot
                          v-if="slotOf(item) !== ''"
                          :name="slotOf(item)"
                          :row="entry.row"
                          :index="entry.index"
                          :row-key="entry.key"
                        />
                        <input
                          v-else-if="isActiveCell(entry.key, item.key) && editor"
                          class="pt-entry-input"
                          :data-session="editor.token"
                          :value="editor.draft"
                          :placeholder="placeholderOf(item)"
                          :inputmode="colOf(item).inputMode === 'decimal' ? 'decimal' : 'text'"
                          :aria-label="colOf(item).title"
                          :aria-invalid="errorFor(entry.key, item.key) !== undefined || undefined"
                          autocomplete="off"
                          spellcheck="false"
                          @input="onEditorInput"
                          @compositionstart="onCompositionStart"
                          @compositionend="onCompositionEnd"
                          @keydown="onEditorKeydown"
                          @blur="onEditorBlur"
                        >
                        <span
                          v-else
                          class="pt-text"
                          :class="{
                            'is-blank': textOf(entry, item) === '',
                            'is-zero-warn': isWarnOf(entry, item),
                            'is-locked': isLockedOf(entry, item),
                          }"
                          :data-placeholder="placeholderOf(item)"
                          :title="titleOf(entry, item)"
                        >
                          {{ textOf(entry, item) }}
                        </span>
                      </div>
                    </td>
                  </template>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
        <table-scrollbars
          ref="vScrollbarsRef"
          mode="strip"
          axis="vertical"
          :wrap-el="wrapEl"
        />
      </div>
      <table-scrollbars
        ref="hScrollbarsRef"
        mode="strip"
        axis="horizontal"
        :wrap-el="wrapEl"
      />
    </div>
    <table-summary-bar
      :label="summaryLabel"
      :segments="summary"
      :note="summaryNote"
    />
    <suggest-layer
      v-if="suggest.activeSuggest.value ?? suggest.lastSuggest.value"
      :suggest="(suggest.activeSuggest.value ?? suggest.lastSuggest.value) as never"
      :items="suggest.sgItems.value"
      :highlight="suggest.sgHighlight.value"
      :keyword="suggest.sgKeyword.value"
      :loading="suggest.sgLoading.value"
      :truncated="suggest.sgTruncated.value"
      :scroll-request="suggest.sgScrollRequest.value"
      :selected-keys="suggest.sgSelectedKeys.value"
      :anchor="anchorEl"
      :open="suggest.sgOpen.value"
      :mode="suggest.sgMode.value"
      @hover="suggest.onHover"
      @update:mode="suggest.setMode"
      @pick="suggest.pickSuggest"
      @update:selected-keys="suggest.onSelectedKeysChange"
      @toggle-row="suggest.toggleSelectedKey"
      @confirm="suggest.confirmMulti"
    />
  </div>
</template>

<style scoped src="../data-table/data-table.css"></style>
<style scoped src="./entry-table.css"></style>
