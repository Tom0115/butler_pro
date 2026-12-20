import { computed, nextTick, onMounted, ref, watch, type ComputedRef, type Ref } from 'vue';
import {
  MIN_COLUMN_WIDTH,
  fillerAfterKeyOf,
  parsePxWidth,
  stickyOffsetsOf,
} from '../core/column-geometry';
import {
  PIN_CENTER_FLOOR,
  whenFontReady,
  useColumnResize,
  type ResizeColumnSpec,
} from './use-column-resize';
import type { PanelColumn, PanelLayout } from './col-settings-types';

export interface ColumnLayoutCol extends ResizeColumnSpec {
  title: string;
  width?: number | string;
  lockWidth?: boolean;
}

export interface ColumnLayoutEngine<Col extends ColumnLayoutCol> {
  pinOf: (key: string) => 'left' | 'right' | null;
  widthOf: (col: Col) => string | undefined;
  commitWidths: (entries: Record<string, number>) => void;
  resetWidth: (key: string) => void;
  setBaselineWidths: (entries: Record<string, number>) => void;
  panelColumns: ComputedRef<PanelColumn[]>;
  setPin: (key: string, pos: 'left' | 'right' | null) => void;
  applyPanelLayout: (layout: PanelLayout) => void;
  resetColumns: () => void;
}

export function useColumnLayout<Row, Col extends ColumnLayoutCol>(options: {
  columns: ComputedRef<Col[]>;
  engine: ColumnLayoutEngine<Col>;
  data: () => readonly Row[];
  cellText: () => (row: Row, col: Col) => string;
  tableEl: Ref<HTMLTableElement | null>;
  wrapEl: Ref<HTMLDivElement | null>;
  leadWidthPx: ComputedRef<number>;
  showSelCol: boolean;
  showIdxCol: boolean;
  isEntry: boolean;
  autoBaseline: boolean;
  onLayoutChange: () => () => void;
}) {
  const { columns, engine, tableEl, wrapEl, leadWidthPx } = options;

  const firstColKey = computed(() => columns.value[0]?.key ?? null);

  const isEndPinned = (col: Col) => engine.pinOf(col.key) === 'right';

  const lastColKey = computed(() => {
    const cols = columns.value;
    return cols.length ? cols[cols.length - 1]!.key : null;
  });

  const nextColIsEndPinned = (col: Col) => {
    const cols = columns.value;
    const i = cols.findIndex((c) => c.key === col.key);
    return i >= 0 && i + 1 < cols.length && engine.pinOf(cols[i + 1]!.key) === 'right';
  };

  function hasHandle(col: Col): boolean {
    if (col.resizable === false) return false;
    return !isEndPinned(col) || col.key !== firstColKey.value;
  }

  const fillerColEl = ref<HTMLTableColElement | null>(null);
  function setFillerColEl(el: unknown) {
    fillerColEl.value = (el as HTMLTableColElement | null) ?? null;
  }

  const fillerAfterKey = computed(() => fillerAfterKeyOf(columns.value, engine.pinOf));

  const fillerSlotIdx = computed(() => {
    const cols = columns.value;
    return cols.findIndex((c) => c.key === fillerAfterKey.value);
  });

  function contentTexts(col: Col): string[] {
    const texts = [col.title];
    const read = options.cellText();
    for (const row of options.data()) {
      const t = read(row, col);
      if (t) texts.push(t);
    }
    return texts;
  }

  const resize = useColumnResize({
    columns: () => columns.value,
    leadColumnWidth: () => leadWidthPx.value,
    tableEl,
    containerEl: wrapEl,
    widthOf: engine.widthOf,
    fillerEl: fillerColEl,
    pinnedOf: (col) => engine.pinOf(col.key) !== null,
    commitWidths: engine.commitWidths,
    resetWidth: engine.resetWidth,
    contentTexts,
    onLayoutChange: () => options.onLayoutChange()(),
    onDragFrame: syncStickyOnDragFrame,
  });

  let baselineApplied = false;
  let disposed = false;
  let rebuildBaseline: (() => void) | null = null;
  if (!options.isEntry && options.autoBaseline) {
    const applyBaseline = () => {
      if (baselineApplied || !options.data().length) return;
      baselineApplied = true;
      void whenFontReady(tableEl.value).then(() => {
        if (disposed) return;
        const entries: Record<string, number> = {};
        for (const col of columns.value) {
          if (col.width == null || col.width === '') continue;
          if (col.lockWidth) continue;
          entries[col.key] = resize.autosizeValueOf(col, null);
        }
        if (Object.keys(entries).length) {
          engine.setBaselineWidths(entries);
          void nextTick(() => resize.relayout());
        }
      });
    };
    rebuildBaseline = () => {
      baselineApplied = false;
      applyBaseline();
    };
    onMounted(() => {
      applyBaseline();
      watch(options.data, applyBaseline);
    });
  }

  function onPanelAutosize(key: string) {
    const col = columns.value.find((c) => c.key === key);
    if (col) resize.autosizeColumn(col);
  }

  function onPanelReset() {
    engine.resetColumns();
    rebuildBaseline?.();
    void nextTick(() => resize.relayout());
  }

  function syncStickyOnDragFrame(widths: Map<string, number>) {
    const table = tableEl.value;
    if (!table) return;
    const cols = columns.value;
    const idxBase = (options.showSelCol ? 1 : 0) + (options.showIdxCol ? 1 : 0);
    const slot = fillerSlotIdx.value;
    const offsets = stickyOffsetsOf(
      cols.map((c) => ({
        key: c.key,
        pin: engine.pinOf(c.key),
        widthPx: widths.get(c.key) ?? parsePxWidth(engine.widthOf(c)) ?? MIN_COLUMN_WIDTH,
      })),
      leadWidthPx.value,
    );
    for (let colIdx = 0; colIdx < cols.length; colIdx++) {
      const offset = offsets.get(cols[colIdx]!.key);
      if (!offset) continue;
      const value = `${Math.round(offset.px)}px`;
      const cellIdx = colIdx + idxBase + (colIdx > slot ? 1 : 0);
      for (const tr of table.rows) {
        const cell = tr.cells[cellIdx];
        if (!cell) continue;
        if (offset.side === 'left') cell.style.left = value;
        else cell.style.right = value;
      }
    }
  }

  function pixelWidthOf(col: Col): number {
    return parsePxWidth(engine.widthOf(col)) ?? MIN_COLUMN_WIDTH;
  }

  function canPinColumn(key: string, _zone: 'left' | 'right'): boolean {
    const cw = wrapEl.value?.clientWidth ?? 0;
    const target = columns.value.find((c) => c.key === key);
    if (!target || cw <= 0) return true;
    let sum = pixelWidthOf(target);
    for (const c of columns.value) {
      if (c.key === key || engine.pinOf(c.key) === null) continue;
      sum += pixelWidthOf(c);
    }
    return sum <= cw - PIN_CENTER_FLOOR;
  }

  function onPanelPin(key: string, pos: 'left' | 'right' | null) {
    if (pos && !canPinColumn(key, pos)) return;
    engine.setPin(key, pos);
  }

  function onPanelLayout(zones: PanelLayout) {
    const curPin = new Map(
      engine.panelColumns.value.map((c) => [c.col.key, c.pinned] as const),
    );
    const left: string[] = [];
    const right: string[] = [];
    const bounced: string[] = [];
    for (const k of zones.left) {
      if (curPin.get(k) === 'left' || canPinColumn(k, 'left')) left.push(k);
      else bounced.push(k);
    }
    for (const k of zones.right) {
      if (curPin.get(k) === 'right' || canPinColumn(k, 'right')) right.push(k);
      else bounced.push(k);
    }
    engine.applyPanelLayout({ left, center: [...zones.center, ...bounced], right });
  }

  function dispose() {
    disposed = true;
  }

  return {
    resize,
    firstColKey,
    lastColKey,
    isEndPinned,
    nextColIsEndPinned,
    hasHandle,
    fillerColEl,
    setFillerColEl,
    fillerAfterKey,
    fillerSlotIdx,
    canPinColumn,
    onPanelPin,
    onPanelLayout,
    onPanelAutosize,
    onPanelReset,
    dispose,
  };
}
