export const DEFAULT_ROW_HEIGHT = 44;
export const MIN_ROW_HEIGHT = 24;
export const MAX_ROW_HEIGHT = 160;
export const DEFAULT_CELL_PADDING_X = 12;
export const MAX_CELL_PADDING_X = 48;

export interface TableMetrics {
  rowHeight: number;
  headerHeight: number;
  cellPaddingX: number;
}

function normalizeHeight(value: number | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  return Math.min(MAX_ROW_HEIGHT, Math.max(MIN_ROW_HEIGHT, Math.round(value)));
}

function normalizeCellPaddingX(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return DEFAULT_CELL_PADDING_X;
  }
  return Math.min(MAX_CELL_PADDING_X, Math.round(value));
}

export function resolveTableMetrics(
  rowHeight?: number,
  headerHeight?: number,
  cellPaddingX?: number,
): TableMetrics {
  const row = normalizeHeight(rowHeight) ?? DEFAULT_ROW_HEIGHT;
  const head = normalizeHeight(headerHeight) ?? row;
  return {
    rowHeight: row,
    headerHeight: head,
    cellPaddingX: normalizeCellPaddingX(cellPaddingX),
  };
}
