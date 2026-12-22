import { SELECTION_COLUMN_WIDTH } from '../data-table/columns';
import {
  resolveSuggestStripLane,
  suggestConfig,
  type SuggestConfig,
} from './suggest-config';

export interface SuggestLayoutColumn {
  width?: number | string;
  flex?: number;
  minWidth?: number;
}

export interface SuggestLayoutInput {
  columns?: readonly SuggestLayoutColumn[];
  configWidth?: number;
  anchorWidth: number;
  viewportWidth: number;
  itemCount: number;
  loading?: boolean;
  truncated?: boolean;
  stacked?: boolean;
  selectionMode?: 'single' | 'multiple';
  modeSwitchable?: boolean;
}

export type SuggestContentKind = 'items' | 'empty' | 'loading';

export interface SuggestLayout {
  variant: 'table' | 'list';
  width: number;
  contentKind: SuggestContentKind;
  headerHeight: number;
  rowHeight: number;
  visibleRows: number;
  skeletonRows: number;
  emptyHeight: number;
  cellPaddingX: number;
  bodyPaddingY: number;
  footerVisible: boolean;
  footerHeight: number;
  scrollContentHeight: number;
  nominalPanelHeight: number;
}

export interface SuggestHeightLayout {
  panelMaxHeight: number;
  contentMaxHeight: number;
  bodyHeight: number;
}

export function preferredColumnWidth(
  width?: number | string,
  defaultWidth = suggestConfig.table.columnDefaultWidth,
): number {
  if (typeof width === 'number' && Number.isFinite(width) && width > 0) {
    return Math.round(width);
  }
  if (typeof width === 'string') {
    const matched = /^(\d+(?:\.\d+)?)px$/i.exec(width.trim());
    if (matched) {
      const value = Number(matched[1]);
      if (Number.isFinite(value) && value > 0) return Math.round(value);
    }
  }
  return defaultWidth;
}

export function resolveColumnMinWidth(
  minWidth?: number,
  fallback = suggestConfig.table.columnMinWidth,
): number {
  if (typeof minWidth !== 'number' || !Number.isFinite(minWidth) || minWidth <= 0) {
    return fallback;
  }
  return Math.max(fallback, Math.round(minWidth));
}

export function resolveSuggestLayout(
  input: SuggestLayoutInput,
  config: SuggestConfig = suggestConfig,
): SuggestLayout {
  const { panel, table, list } = config;
  const columns = input.columns ?? [];
  const variant: 'table' | 'list' = columns.length > 0 ? 'table' : 'list';
  const isTable = variant === 'table';
  const isMultiple = input.selectionMode === 'multiple';
  const reserveSelectionLane = isTable && (isMultiple || input.modeSwitchable === true);
  const viewportWidth =
    Number.isFinite(input.viewportWidth) && input.viewportWidth > 0
      ? Math.floor(input.viewportWidth)
      : 1024;
  const viewportCap = Math.max(1, viewportWidth - panel.margin * 2);
  const hasConfigWidth =
    typeof input.configWidth === 'number' &&
    Number.isFinite(input.configWidth) &&
    input.configWidth > 0;

  let width: number;

  if (variant === 'table') {
    const preferredTotal =
      columns.reduce(
        (sum, column) => sum + preferredColumnWidth(column.width, table.columnDefaultWidth),
        0,
      ) +
      (reserveSelectionLane ? SELECTION_COLUMN_WIDTH : 0) +
      panel.border +
      resolveSuggestStripLane(table);
    const desired = hasConfigWidth
      ? Math.round(input.configWidth as number)
      : preferredTotal;
    const maxOuter = Math.min(table.maxWidth, viewportCap);
    const minOuter = Math.min(table.minWidth, maxOuter);
    width = Math.max(minOuter, Math.min(maxOuter, desired));
  } else {
    const anchorWidth =
      Number.isFinite(input.anchorWidth) && input.anchorWidth > 0
        ? Math.round(input.anchorWidth)
        : 0;
    const desired = hasConfigWidth
      ? Math.round(input.configWidth as number)
      : Math.max(list.defaultWidth, Math.min(anchorWidth, list.maxWidth));
    const maxOuter = Math.min(list.maxWidth, viewportCap);
    const minOuter = Math.min(list.minWidth, maxOuter);
    width = Math.max(minOuter, Math.min(maxOuter, desired));
  }

  const contentKind: SuggestContentKind =
    input.itemCount <= 0 ? (input.loading ? 'loading' : 'empty') : 'items';
  const headerHeight = isTable ? table.headerHeight : 0;
  const rowHeight = isTable
    ? input.stacked
      ? table.stackedRowHeight
      : table.rowHeight
    : list.rowHeight;
  const maxVisibleRows = isTable ? table.maxVisibleRows : list.maxVisibleRows;
  const skeletonRows = isTable ? table.skeletonRows : list.skeletonRows;
  const emptyHeight = isTable ? table.emptyHeight : list.emptyHeight;
  const cellPaddingX = isTable ? table.cellPaddingX : list.cellPaddingX;
  const bodyPaddingY = isTable ? 0 : list.padY;
  const visibleRows =
    contentKind === 'items'
      ? Math.min(input.itemCount, maxVisibleRows)
      : contentKind === 'loading'
        ? skeletonRows
        : 0;
  const bodyHeight =
    contentKind === 'empty'
      ? emptyHeight
      : contentKind === 'loading'
        ? skeletonRows * rowHeight
        : visibleRows * rowHeight;
  const footerVisible =
    input.modeSwitchable === true
      ? true
      : contentKind === 'items' && (input.truncated === true || isMultiple);
  const footerHeight = footerVisible
    ? isTable
      ? table.footerHeight
      : list.footerHeight
    : 0;
  const scrollContentHeight = headerHeight + bodyPaddingY + bodyHeight;
  const nominalPanelHeight = panel.border + scrollContentHeight + footerHeight;

  return {
    variant,
    width,
    contentKind,
    headerHeight,
    rowHeight,
    visibleRows,
    skeletonRows,
    emptyHeight,
    cellPaddingX,
    bodyPaddingY,
    footerVisible,
    footerHeight,
    scrollContentHeight,
    nominalPanelHeight,
  };
}

function resolveTableBodyHeight(
  layout: SuggestLayout,
  contentMaxHeight: number,
  config: SuggestConfig,
): number {
  const cap = Math.max(0, contentMaxHeight);
  const desired = layout.scrollContentHeight;
  if (
    layout.variant !== 'table' ||
    layout.contentKind === 'empty' ||
    !config.table.viewportFitRows
  ) {
    return Math.min(desired, cap);
  }
  if (desired <= cap) return desired;
  if (layout.visibleRows <= 0 || layout.rowHeight <= 0) return Math.min(desired, cap);
  const fitRows = Math.floor(Math.max(0, cap - layout.headerHeight) / layout.rowHeight);
  const minRows = Math.min(
    layout.visibleRows,
    Math.max(1, config.table.minVisibleRows),
  );
  if (fitRows < minRows) return Math.min(desired, cap);
  return layout.headerHeight + Math.min(layout.visibleRows, fitRows) * layout.rowHeight;
}

export function resolveSuggestHeight(
  layout: SuggestLayout,
  availableHeight: number,
  config: SuggestConfig = suggestConfig,
  reservedBottomHeight = 0,
): SuggestHeightLayout {
  const cap =
    Number.isFinite(availableHeight) && availableHeight > 0
      ? Math.max(0, Math.floor(availableHeight))
      : layout.nominalPanelHeight;
  const tableReserve =
    layout.variant === 'table' &&
    Number.isFinite(reservedBottomHeight) &&
    reservedBottomHeight > 0
      ? Math.floor(reservedBottomHeight)
      : 0;
  const panelMaxHeight = Math.min(layout.nominalPanelHeight + tableReserve, cap);
  const contentMaxHeight = Math.max(
    0,
    panelMaxHeight - config.panel.border - layout.footerHeight,
  );
  const appliedReserve = Math.min(tableReserve, contentMaxHeight);
  const rowContentBudget = Math.max(0, contentMaxHeight - appliedReserve);
  const rowBodyHeight = resolveTableBodyHeight(layout, rowContentBudget, config);
  return {
    panelMaxHeight,
    contentMaxHeight,
    bodyHeight:
      layout.variant === 'table' ? rowBodyHeight + appliedReserve : rowBodyHeight,
  };
}
