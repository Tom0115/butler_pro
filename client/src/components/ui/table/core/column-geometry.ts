import type { ColumnFixed } from './types';

export const MIN_COLUMN_WIDTH = 60;

export interface GeometryColumnSpec {
  key: string;
  width?: number | string;
  lockWidth?: boolean;
  fixed?: ColumnFixed;
  minWidth?: number;
}

export interface ResolvedColumnWidth {
  css: string | undefined;
  px: number | null;
  elastic: boolean;
}

export interface StickyColumnInput {
  key: string;
  pin: ColumnFixed | null;
  widthPx: number | null;
}

export interface StickyOffset {
  side: 'left' | 'right';
  px: number;
}

export interface ResolvedColumnGeometry<Col extends GeometryColumnSpec = GeometryColumnSpec> {
  col: Col;
  key: string;
  pin: ColumnFixed | null;
  cssWidth: string | undefined;
  pxWidth: number | null;
  elastic: boolean;
  invalidPinnedWidth: boolean;
}

export interface ColumnGeometry<Col extends GeometryColumnSpec = GeometryColumnSpec> {
  columns: ResolvedColumnGeometry<Col>[];
  byKey: Map<string, ResolvedColumnGeometry<Col>>;
  stickyOffsets: Map<string, StickyOffset>;
  fillerAfterKey: string | null;
  elasticInDom: boolean;
  issues: string[];
}

export interface ColumnGeometryInput<Col extends GeometryColumnSpec> {
  columns: readonly Col[];
  persistedWidths: Record<string, number>;
  baselines?: Record<string, number>;
  allowBaseline?: boolean;
  pinOf: (key: string) => ColumnFixed | null;
  leadWidthPx: number;
  liveWidths?: ReadonlyMap<string, number> | null;
}

const PX_WIDTH_RE = /^(-?\d+(?:\.\d+)?)px$/i;

export function parsePxWidth(css: string | undefined): number | null {
  if (css == null) return null;
  const match = PX_WIDTH_RE.exec(css.trim());
  if (!match) return null;
  const value = Number.parseFloat(match[1]!);
  return Number.isFinite(value) ? value : null;
}

export function resolveColumnWidth(
  spec: { width?: number | string; lockWidth?: boolean },
  override: number | undefined,
  baseline: number | undefined,
  allowBaseline: boolean,
): ResolvedColumnWidth {
  if (override != null && Number.isFinite(override)) {
    return { css: `${override}px`, px: override, elastic: false };
  }
  if (typeof spec.width === 'number' && Number.isFinite(spec.width)) {
    if (
      !spec.lockWidth &&
      allowBaseline &&
      baseline != null &&
      Number.isFinite(baseline) &&
      baseline > 0
    ) {
      return { css: `${baseline}px`, px: baseline, elastic: false };
    }
    return { css: `${spec.width}px`, px: spec.width, elastic: false };
  }
  if (typeof spec.width === 'string') {
    const text = spec.width.trim();
    if (!text) return { css: undefined, px: null, elastic: true };
    return { css: text, px: parsePxWidth(text), elastic: false };
  }
  return { css: undefined, px: null, elastic: true };
}

export function stickyOffsetsOf(
  columns: readonly StickyColumnInput[],
  leadWidthPx: number,
): Map<string, StickyOffset> {
  const offsets = new Map<string, StickyOffset>();
  let acc = leadWidthPx;
  for (const column of columns) {
    if (column.pin === 'left') {
      offsets.set(column.key, { side: 'left', px: acc });
      acc += column.widthPx ?? MIN_COLUMN_WIDTH;
    }
  }
  acc = 0;
  for (let i = columns.length - 1; i >= 0; i--) {
    const column = columns[i]!;
    if (column.pin === 'right') {
      offsets.set(column.key, { side: 'right', px: acc });
      acc += column.widthPx ?? MIN_COLUMN_WIDTH;
    }
  }
  return offsets;
}

export function fillerAfterKeyOf(
  columns: readonly { key: string }[],
  pinOf: (key: string) => ColumnFixed | null,
): string | null {
  const i = columns.findIndex((column) => pinOf(column.key) === 'right');
  const idx = i < 0 ? columns.length - 1 : i - 1;
  return idx >= 0 ? columns[idx]!.key : null;
}

export function isPinnedEdge(
  columns: readonly { key: string }[],
  pinOf: (key: string) => ColumnFixed | null,
  key: string,
  side: 'left' | 'right',
): boolean {
  const i = columns.findIndex((column) => column.key === key);
  if (i < 0) return false;
  if (side === 'left') {
    return pinOf(key) === 'left' && pinOf(columns[i + 1]?.key ?? '') !== 'left';
  }
  return pinOf(key) === 'right' && pinOf(columns[i - 1]?.key ?? '') !== 'right';
}

export function buildColumnGeometry<Col extends GeometryColumnSpec>(
  input: ColumnGeometryInput<Col>,
): ColumnGeometry<Col> {
  const issues: string[] = [];
  const columns: ResolvedColumnGeometry<Col>[] = [];
  for (const col of input.columns) {
    const key = col.key;
    const pin = input.pinOf(key);
    const live = input.liveWidths?.get(key);
    const resolved =
      live != null && Number.isFinite(live)
        ? { css: `${live}px`, px: live, elastic: false }
        : resolveColumnWidth(
            col,
            input.persistedWidths[key],
            input.baselines?.[key],
            input.allowBaseline === true,
          );
    let cssWidth = resolved.css;
    let pxWidth = resolved.px;
    let invalidPinnedWidth = false;
    if (pin != null && pxWidth == null) {
      invalidPinnedWidth = true;
      issues.push(`pinned column "${key}" requires a numeric pixel width`);
      pxWidth = MIN_COLUMN_WIDTH;
      cssWidth = `${MIN_COLUMN_WIDTH}px`;
    }
    columns.push({
      col,
      key,
      pin,
      cssWidth,
      pxWidth,
      elastic: cssWidth == null,
      invalidPinnedWidth,
    });
  }
  const stickyOffsets = stickyOffsetsOf(
    columns.map((column) => ({ key: column.key, pin: column.pin, widthPx: column.pxWidth })),
    input.leadWidthPx,
  );
  return {
    columns,
    byKey: new Map(columns.map((column) => [column.key, column] as const)),
    stickyOffsets,
    fillerAfterKey: fillerAfterKeyOf(input.columns, input.pinOf),
    elasticInDom: columns.some((column) => column.elastic),
    issues,
  };
}
