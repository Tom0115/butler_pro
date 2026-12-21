export interface SuggestTableScrollInput {
  activeIndex: number;
  rowHeight: number;
  headerHeight: number;
  clientHeight: number;
  scrollTop: number;
}

export function resolveSuggestTableScrollTop(
  input: SuggestTableScrollInput,
): number | null {
  const scrollTop =
    Number.isFinite(input.scrollTop) && input.scrollTop > 0 ? input.scrollTop : 0;
  if (!Number.isFinite(input.activeIndex) || input.activeIndex < 0) {
    return scrollTop > 0 ? 0 : null;
  }
  if (!Number.isFinite(input.rowHeight) || input.rowHeight <= 0) return null;
  const headerHeight =
    Number.isFinite(input.headerHeight) && input.headerHeight > 0
      ? input.headerHeight
      : 0;
  const clientHeight =
    Number.isFinite(input.clientHeight) && input.clientHeight > 0
      ? input.clientHeight
      : 0;
  const visibleHeight = Math.max(0, clientHeight - headerHeight);
  const rowsPerPage = Math.max(1, Math.floor(visibleHeight / input.rowHeight));
  const rowTop = input.activeIndex * input.rowHeight;
  const rowBottom = rowTop + input.rowHeight;
  if (rowTop < scrollTop) return rowTop;
  if (rowBottom > scrollTop + visibleHeight) {
    return Math.max(0, (input.activeIndex - rowsPerPage + 1) * input.rowHeight);
  }
  return null;
}
