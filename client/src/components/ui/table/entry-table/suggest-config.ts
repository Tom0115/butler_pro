import { MIN_COLUMN_WIDTH } from '../data-table/columns';

export interface SuggestPanelConfig {
  border: number;
  margin: number;
}

export type SuggestScrollbarMode = 'overlay' | 'strip';

export interface SuggestTableConfig {
  minWidth: number;
  maxWidth: number;
  headerHeight: number;
  rowHeight: number;
  stackedRowHeight: number;
  maxVisibleRows: number;
  minVisibleRows: number;
  preferredRows: number;
  emptyHeight: number;
  skeletonRows: number;
  footerHeight: number;
  cellPaddingX: number;
  columnDefaultWidth: number;
  columnMinWidth: number;
  viewportFitRows: boolean;
  scrollbarMode: SuggestScrollbarMode;
  scrollbarSize: number;
  scrollbarGutter: number;
  scrollbarRadius: number;
}

export interface SuggestListConfig {
  minWidth: number;
  maxWidth: number;
  defaultWidth: number;
  rowHeight: number;
  maxVisibleRows: number;
  preferredRows: number;
  emptyHeight: number;
  skeletonRows: number;
  footerHeight: number;
  cellPaddingX: number;
  padY: number;
}

export interface SuggestConfig {
  panel: SuggestPanelConfig;
  table: SuggestTableConfig;
  list: SuggestListConfig;
}

export interface SuggestConfigInput {
  panel?: Partial<SuggestPanelConfig>;
  table?: Partial<SuggestTableConfig>;
  list?: Partial<SuggestListConfig>;
}

export const SUGGEST_CONFIG_INPUT: SuggestConfigInput = {
  panel: {
    border: 2,
    margin: 8,
  },
  table: {
    minWidth: 520,
    maxWidth: 880,
    headerHeight: 40,
    rowHeight: 44,
    stackedRowHeight: 60,
    maxVisibleRows: 10,
    minVisibleRows: 1,
    preferredRows: 4,
    emptyHeight: 160,
    skeletonRows: 4,
    footerHeight: 36,
    cellPaddingX: 14,
    columnDefaultWidth: 120,
    columnMinWidth: 60,
    viewportFitRows: true,
    scrollbarMode: 'strip',
    scrollbarSize: 10,
    scrollbarGutter: 7,
    scrollbarRadius: 5,
  },
  list: {
    minWidth: 280,
    maxWidth: 480,
    defaultWidth: 360,
    rowHeight: 36,
    maxVisibleRows: 8,
    preferredRows: 3,
    emptyHeight: 120,
    skeletonRows: 3,
    footerHeight: 32,
    cellPaddingX: 12,
    padY: 8,
  },
};

function normalizeInt(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return Math.min(max, Math.max(min, Math.round(fallback)));
  }
  return Math.min(max, Math.max(min, Math.round(value)));
}

function normalizeGrid4(
  value: unknown,
  fallback: number,
  min = 24,
  max = 240,
): number {
  const source =
    typeof value === 'number' && Number.isFinite(value) && value > 0
      ? value
      : fallback;
  const clamped = Math.min(max, Math.max(min, Math.round(source)));
  const snapped = Math.round(clamped / 4) * 4;
  return Math.min(max, Math.max(min, snapped));
}

function normalizeBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function normalizeScrollbarMode(value: unknown): SuggestScrollbarMode {
  return value === 'overlay' || value === 'strip' ? value : 'strip';
}

export function normalizeSuggestConfig(input: SuggestConfigInput): SuggestConfig {
  const panelInput = input.panel ?? {};
  const tableInput = input.table ?? {};
  const listInput = input.list ?? {};

  const border = normalizeInt(panelInput.border, 2, 0, 16);
  const margin = normalizeInt(panelInput.margin, 8, 0, 64);

  const tableMinWidth = normalizeInt(tableInput.minWidth, 520, 1, 4000);
  const tableMaxWidth = Math.max(
    tableMinWidth,
    normalizeInt(tableInput.maxWidth, 880, 1, 4000),
  );
  const tableMaxVisibleRows = normalizeInt(tableInput.maxVisibleRows, 10, 1, 50);
  const tableMinVisibleRows = normalizeInt(
    tableInput.minVisibleRows,
    1,
    1,
    tableMaxVisibleRows,
  );
  const tablePreferredRows = normalizeInt(
    tableInput.preferredRows,
    4,
    1,
    tableMaxVisibleRows,
  );
  const tableSkeletonRows = normalizeInt(
    tableInput.skeletonRows,
    4,
    1,
    tableMaxVisibleRows,
  );
  const columnMinWidth = Math.max(
    MIN_COLUMN_WIDTH,
    normalizeInt(tableInput.columnMinWidth, 60, 1, 2000),
  );
  const columnDefaultWidth = Math.max(
    columnMinWidth,
    normalizeInt(tableInput.columnDefaultWidth, 120, 1, 2000),
  );

  const listMinWidth = normalizeInt(listInput.minWidth, 280, 1, 4000);
  const listMaxWidth = Math.max(
    listMinWidth,
    normalizeInt(listInput.maxWidth, 480, 1, 4000),
  );
  const listDefaultWidth = normalizeInt(listInput.defaultWidth, 360, 1, 4000);
  const listVisibleRows = normalizeInt(listInput.maxVisibleRows, 8, 1, 50);
  const listPreferredRows = normalizeInt(
    listInput.preferredRows,
    3,
    1,
    listVisibleRows,
  );

  return {
    panel: { border, margin },
    table: {
      minWidth: tableMinWidth,
      maxWidth: tableMaxWidth,
      headerHeight: normalizeGrid4(tableInput.headerHeight, 40),
      rowHeight: normalizeGrid4(tableInput.rowHeight, 44),
      stackedRowHeight: normalizeGrid4(tableInput.stackedRowHeight, 60),
      maxVisibleRows: tableMaxVisibleRows,
      minVisibleRows: tableMinVisibleRows,
      preferredRows: tablePreferredRows,
      emptyHeight: normalizeGrid4(tableInput.emptyHeight, 160),
      skeletonRows: tableSkeletonRows,
      footerHeight: normalizeGrid4(tableInput.footerHeight, 36),
      cellPaddingX: normalizeInt(tableInput.cellPaddingX, 14, 0, 48),
      columnDefaultWidth,
      columnMinWidth,
      viewportFitRows: normalizeBoolean(tableInput.viewportFitRows, true),
      scrollbarMode: normalizeScrollbarMode(tableInput.scrollbarMode),
      scrollbarSize: normalizeInt(tableInput.scrollbarSize, 10, 4, 24),
      scrollbarGutter: normalizeInt(tableInput.scrollbarGutter, 7, 0, 16),
      scrollbarRadius: normalizeInt(tableInput.scrollbarRadius, 5, 0, 12),
    },
    list: {
      minWidth: listMinWidth,
      maxWidth: listMaxWidth,
      defaultWidth: Math.min(listMaxWidth, Math.max(listMinWidth, listDefaultWidth)),
      rowHeight: normalizeGrid4(listInput.rowHeight, 36),
      maxVisibleRows: listVisibleRows,
      preferredRows: listPreferredRows,
      emptyHeight: normalizeGrid4(listInput.emptyHeight, 120),
      skeletonRows: normalizeInt(
        listInput.skeletonRows,
        3,
        1,
        listVisibleRows,
      ),
      footerHeight: normalizeGrid4(listInput.footerHeight, 32),
      cellPaddingX: normalizeInt(listInput.cellPaddingX, 12, 0, 48),
      padY: normalizeInt(listInput.padY, 8, 0, 64),
    },
  };
}

export const suggestConfig: SuggestConfig = normalizeSuggestConfig(SUGGEST_CONFIG_INPUT);

export function resolveSuggestStripLane(table: SuggestTableConfig): number {
  return table.scrollbarMode === 'strip'
    ? table.scrollbarSize + table.scrollbarGutter
    : 0;
}
