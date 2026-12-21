import { MIN_COLUMN_WIDTH } from '../data-table/columns';

export const SUGGEST_PANEL_BORDER = 2;
export const SUGGEST_PANEL_MARGIN = 8;
export const SUGGEST_TABLE_MIN_WIDTH = 520;
export const SUGGEST_TABLE_MAX_WIDTH = 840;
export const SUGGEST_TABLE_TH_H = 40;
export const SUGGEST_TABLE_ROW_H = 44;
export const SUGGEST_TABLE_STACK_ROW_H = 60;
export const SUGGEST_TABLE_MAX_VISIBLE_ROWS = 10;
export const SUGGEST_TABLE_EMPTY_H = 160;
export const SUGGEST_TABLE_SKELETON_ROWS = 4;
export const SUGGEST_TABLE_FOOTER_H = 36;
export const SUGGEST_TABLE_CELL_PAD_X = 14;
export const SUGGEST_LIST_MIN_WIDTH = 280;
export const SUGGEST_LIST_MAX_WIDTH = 480;
export const SUGGEST_LIST_DEFAULT_WIDTH = 360;
export const SUGGEST_LIST_ROW_H = 36;
export const SUGGEST_LIST_MAX_VISIBLE_ROWS = 8;
export const SUGGEST_LIST_EMPTY_H = 120;
export const SUGGEST_LIST_SKELETON_ROWS = 3;
export const SUGGEST_LIST_FOOTER_H = 32;
export const SUGGEST_LIST_CELL_PAD_X = 12;
export const SUGGEST_LIST_PAD_Y = 8;
export const SUGGEST_COLUMN_DEFAULT_WIDTH = 120;
export const SUGGEST_COLUMN_MIN_WIDTH = MIN_COLUMN_WIDTH;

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

export function preferredColumnWidth(width?: number | string): number {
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
  return SUGGEST_COLUMN_DEFAULT_WIDTH;
}

export function resolveColumnMinWidth(minWidth?: number): number {
  if (typeof minWidth !== 'number' || !Number.isFinite(minWidth) || minWidth <= 0) {
    return SUGGEST_COLUMN_MIN_WIDTH;
  }
  return Math.max(SUGGEST_COLUMN_MIN_WIDTH, Math.round(minWidth));
}

export function resolveSuggestLayout(input: SuggestLayoutInput): SuggestLayout {
  const columns = input.columns ?? [];
  const variant: 'table' | 'list' = columns.length > 0 ? 'table' : 'list';
  const viewportWidth =
    Number.isFinite(input.viewportWidth) && input.viewportWidth > 0
      ? Math.floor(input.viewportWidth)
      : 1024;
  const viewportCap = Math.max(1, viewportWidth - SUGGEST_PANEL_MARGIN * 2);
  const hasConfigWidth =
    typeof input.configWidth === 'number' &&
    Number.isFinite(input.configWidth) &&
    input.configWidth > 0;

  let width: number;

  if (variant === 'table') {
    const preferredTotal =
      columns.reduce((sum, column) => sum + preferredColumnWidth(column.width), 0) +
      SUGGEST_PANEL_BORDER;
    const desired = hasConfigWidth
      ? Math.round(input.configWidth as number)
      : preferredTotal;
    const maxOuter = Math.min(SUGGEST_TABLE_MAX_WIDTH, viewportCap);
    const minOuter = Math.min(SUGGEST_TABLE_MIN_WIDTH, maxOuter);
    width = Math.max(minOuter, Math.min(maxOuter, desired));
  } else {
    const anchorWidth =
      Number.isFinite(input.anchorWidth) && input.anchorWidth > 0
        ? Math.round(input.anchorWidth)
        : 0;
    const desired = hasConfigWidth
      ? Math.round(input.configWidth as number)
      : Math.max(
          SUGGEST_LIST_DEFAULT_WIDTH,
          Math.min(anchorWidth, SUGGEST_LIST_MAX_WIDTH),
        );
    const maxOuter = Math.min(SUGGEST_LIST_MAX_WIDTH, viewportCap);
    const minOuter = Math.min(SUGGEST_LIST_MIN_WIDTH, maxOuter);
    width = Math.max(minOuter, Math.min(maxOuter, desired));
  }

  const isTable = variant === 'table';
  const contentKind: SuggestContentKind =
    input.itemCount <= 0 ? (input.loading ? 'loading' : 'empty') : 'items';
  const headerHeight = isTable ? SUGGEST_TABLE_TH_H : 0;
  const rowHeight = isTable
    ? input.stacked
      ? SUGGEST_TABLE_STACK_ROW_H
      : SUGGEST_TABLE_ROW_H
    : SUGGEST_LIST_ROW_H;
  const maxVisibleRows = isTable
    ? SUGGEST_TABLE_MAX_VISIBLE_ROWS
    : SUGGEST_LIST_MAX_VISIBLE_ROWS;
  const skeletonRows = isTable
    ? SUGGEST_TABLE_SKELETON_ROWS
    : SUGGEST_LIST_SKELETON_ROWS;
  const emptyHeight = isTable ? SUGGEST_TABLE_EMPTY_H : SUGGEST_LIST_EMPTY_H;
  const cellPaddingX = isTable ? SUGGEST_TABLE_CELL_PAD_X : SUGGEST_LIST_CELL_PAD_X;
  const bodyPaddingY = isTable ? 0 : SUGGEST_LIST_PAD_Y;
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
  const footerVisible = input.truncated === true && contentKind === 'items';
  const footerHeight = footerVisible
    ? isTable
      ? SUGGEST_TABLE_FOOTER_H
      : SUGGEST_LIST_FOOTER_H
    : 0;
  const scrollContentHeight = headerHeight + bodyPaddingY + bodyHeight;
  const nominalPanelHeight =
    SUGGEST_PANEL_BORDER + scrollContentHeight + footerHeight;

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

function resolveTableBodyHeight(layout: SuggestLayout, contentMaxHeight: number): number {
  const cap = Math.max(0, contentMaxHeight);
  const desired = layout.scrollContentHeight;
  if (layout.variant !== 'table' || layout.contentKind === 'empty') {
    return Math.min(desired, cap);
  }
  if (desired <= cap) return desired;
  if (layout.visibleRows <= 0 || layout.rowHeight <= 0) return Math.min(desired, cap);
  const fitRows = Math.floor(Math.max(0, cap - layout.headerHeight) / layout.rowHeight);
  if (fitRows < 1) return Math.min(desired, cap);
  return layout.headerHeight + Math.min(layout.visibleRows, fitRows) * layout.rowHeight;
}

export function resolveSuggestHeight(
  layout: SuggestLayout,
  availableHeight: number,
): SuggestHeightLayout {
  const cap =
    Number.isFinite(availableHeight) && availableHeight > 0
      ? Math.max(0, Math.floor(availableHeight))
      : layout.nominalPanelHeight;
  const panelMaxHeight = Math.min(layout.nominalPanelHeight, cap);
  const contentMaxHeight = Math.max(
    0,
    panelMaxHeight - SUGGEST_PANEL_BORDER - layout.footerHeight,
  );
  return {
    panelMaxHeight,
    contentMaxHeight,
    bodyHeight: resolveTableBodyHeight(layout, contentMaxHeight),
  };
}
