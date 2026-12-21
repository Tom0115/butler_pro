import { allocateFlexWidths } from '../data-table/columns';

export const SUGGEST_PANEL_BORDER = 2;
export const SUGGEST_PANEL_MARGIN = 8;
export const SUGGEST_TABLE_MIN_WIDTH = 360;
export const SUGGEST_TABLE_DEFAULT_MIN_WIDTH = 420;
export const SUGGEST_TABLE_MAX_WIDTH = 560;
export const SUGGEST_LIST_MIN_WIDTH = 280;
export const SUGGEST_LIST_MAX_WIDTH = 480;
export const SUGGEST_LIST_DEFAULT_WIDTH = 360;
export const SUGGEST_COLUMN_DEFAULT_WIDTH = 120;
export const SUGGEST_COLUMN_MIN_WIDTH = 56;
export const SUGGEST_TH_H = 36;
export const SUGGEST_ROW_H = 36;
export const SUGGEST_STACK_ROW_H = 52;
export const SUGGEST_MAX_VISIBLE_ROWS = 8;
export const SUGGEST_EMPTY_H = 120;
export const SUGGEST_SKELETON_ROWS = 3;
export const SUGGEST_FOOTER_H = 32;
export const SUGGEST_LIST_PAD_Y = 8;

export interface SuggestLayoutColumn {
  width?: number | string;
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
  columnWidths: number[];
  horizontalScroll: boolean;
  contentKind: SuggestContentKind;
  headerHeight: number;
  rowHeight: number;
  stackedRowHeight: number;
  visibleRows: number;
  skeletonRows: number;
  emptyHeight: number;
  bodyPaddingY: number;
  footerVisible: boolean;
  footerHeight: number;
  scrollContentHeight: number;
  nominalPanelHeight: number;
}

export interface SuggestHeightLayout {
  panelMaxHeight: number;
  contentMaxHeight: number;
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
  let columnWidths: number[] = [];
  let horizontalScroll = false;

  if (variant === 'table') {
    const preferred = columns.map((column) => preferredColumnWidth(column.width));
    const preferredTotal = preferred.reduce((sum, value) => sum + value, 0);
    const desired = hasConfigWidth
      ? Math.round(input.configWidth as number)
      : Math.max(SUGGEST_TABLE_DEFAULT_MIN_WIDTH, preferredTotal);
    const maxOuter = Math.min(SUGGEST_TABLE_MAX_WIDTH, viewportCap);
    const minOuter = Math.min(SUGGEST_TABLE_MIN_WIDTH, maxOuter);
    width = Math.max(minOuter, Math.min(maxOuter, desired));
    const contentWidth = Math.max(0, width - SUGGEST_PANEL_BORDER);
    const minTotal = preferred.length * SUGGEST_COLUMN_MIN_WIDTH;
    if (minTotal > contentWidth) {
      columnWidths = preferred.map(() => SUGGEST_COLUMN_MIN_WIDTH);
      horizontalScroll = true;
    } else {
      const allocation = allocateFlexWidths(
        preferred.map((value, index) => ({
          key: String(index),
          flex: value,
          min: SUGGEST_COLUMN_MIN_WIDTH,
        })),
        contentWidth,
      );
      columnWidths = preferred.map(
        (_, index) => allocation.get(String(index)) ?? SUGGEST_COLUMN_MIN_WIDTH,
      );
    }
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

  const contentKind: SuggestContentKind =
    input.itemCount <= 0 ? (input.loading ? 'loading' : 'empty') : 'items';
  const headerHeight = variant === 'table' ? SUGGEST_TH_H : 0;
  const rowHeight = input.stacked ? SUGGEST_STACK_ROW_H : SUGGEST_ROW_H;
  const bodyPaddingY = variant === 'list' ? SUGGEST_LIST_PAD_Y : 0;
  const visibleRows =
    contentKind === 'items'
      ? Math.min(input.itemCount, SUGGEST_MAX_VISIBLE_ROWS)
      : contentKind === 'loading'
        ? SUGGEST_SKELETON_ROWS
        : 0;
  const bodyHeight =
    contentKind === 'empty'
      ? SUGGEST_EMPTY_H
      : contentKind === 'loading'
        ? SUGGEST_SKELETON_ROWS * rowHeight
        : visibleRows * rowHeight;
  const footerVisible = input.truncated === true && contentKind === 'items';
  const footerHeight = footerVisible ? SUGGEST_FOOTER_H : 0;
  const scrollContentHeight = headerHeight + bodyPaddingY + bodyHeight;
  const nominalPanelHeight =
    SUGGEST_PANEL_BORDER + scrollContentHeight + footerHeight;

  return {
    variant,
    width,
    columnWidths,
    horizontalScroll,
    contentKind,
    headerHeight,
    rowHeight,
    stackedRowHeight: SUGGEST_STACK_ROW_H,
    visibleRows,
    skeletonRows: SUGGEST_SKELETON_ROWS,
    emptyHeight: SUGGEST_EMPTY_H,
    bodyPaddingY,
    footerVisible,
    footerHeight,
    scrollContentHeight,
    nominalPanelHeight,
  };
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
  return { panelMaxHeight, contentMaxHeight };
}
