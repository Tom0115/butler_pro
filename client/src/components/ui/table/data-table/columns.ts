import type {
  DataTableColumn,
  TableColumnFixed,
  TableItemKind,
  TableLayoutItem,
  TablePersistedState,
} from './types';

export const DEFAULT_COLUMN_WIDTH = 120;
export const MIN_COLUMN_WIDTH = 60;
export const MAX_COLUMN_WIDTH = 2000;
export const SELECTION_COLUMN_WIDTH = 40;
export const INDEX_COLUMN_WIDTH = 60;
export const SELECTION_COLUMN_KEY = '__select__';
export const INDEX_COLUMN_KEY = '__index__';
export const FILLER_COLUMN_KEY = '__filler__';

export type FlexDeclarationIssue = 'invalid' | 'width-conflict' | 'fixed-conflict';

export function emptyTableState(): TablePersistedState {
  return { widths: {}, visibility: {}, flexOverrides: {} };
}

export function clampColumnWidth(width: number, minWidth?: number): number {
  const requestedFloor =
    typeof minWidth === 'number' && Number.isFinite(minWidth)
      ? Math.floor(minWidth)
      : MIN_COLUMN_WIDTH;
  const floor = Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, requestedFloor));
  const base = Number.isFinite(width) ? width : floor;
  return Math.round(Math.min(MAX_COLUMN_WIDTH, Math.max(floor, base)));
}

export function flexDeclarationIssue<Row extends object>(
  column: DataTableColumn<Row>,
): FlexDeclarationIssue | null {
  const flex = column.flex;
  if (flex == null) return null;
  if (typeof flex !== 'number' || !Number.isFinite(flex) || flex <= 0) return 'invalid';
  if (typeof column.width === 'number' && Number.isFinite(column.width)) {
    return 'width-conflict';
  }
  if (column.fixed != null) return 'fixed-conflict';
  return null;
}

export function isFlexColumn<Row extends object>(
  column: DataTableColumn<Row>,
): boolean {
  return column.flex != null && flexDeclarationIssue(column) === null;
}

export function resolveFlexMinWidth<Row extends object>(
  column: DataTableColumn<Row>,
): number {
  const requested =
    typeof column.minWidth === 'number' && Number.isFinite(column.minWidth)
      ? Math.floor(column.minWidth)
      : MIN_COLUMN_WIDTH;
  return Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, requested));
}

export function resolveColumnWidth<Row extends object>(
  column: DataTableColumn<Row>,
  persisted: number | undefined,
): number {
  const raw =
    persisted !== undefined
      ? persisted
      : typeof column.width === 'number' && Number.isFinite(column.width)
        ? column.width
        : DEFAULT_COLUMN_WIDTH;
  return clampColumnWidth(raw, column.minWidth);
}

export function resolveVisibleKeys<Row extends object>(
  columns: readonly DataTableColumn<Row>[],
  visibility: Readonly<Record<string, boolean>>,
): Set<string> {
  const visible = new Set<string>();
  for (const column of columns) {
    const key = String(column.key);
    const override = visibility[key];
    if (override !== undefined && column.hideable !== false) {
      if (override) visible.add(key);
      continue;
    }
    if (column.hideable === false || !column.defaultHidden) visible.add(key);
  }
  if (visible.size > 0 || columns.length === 0) return visible;
  for (const column of columns) {
    if (!column.defaultHidden || column.hideable === false) {
      visible.add(String(column.key));
      return visible;
    }
  }
  for (const column of columns) {
    if (column.hideable !== false) {
      visible.add(String(column.key));
      return visible;
    }
  }
  visible.add(String(columns[0]!.key));
  return visible;
}

export function visibilityOverridesFromVisibleSet<Row extends object>(
  columns: readonly DataTableColumn<Row>[],
  visibleKeys: ReadonlySet<string>,
): Record<string, boolean> {
  const defaultVisible = resolveVisibleKeys(columns, {});
  const overrides: Record<string, boolean> = {};
  for (const column of columns) {
    if (column.hideable === false) continue;
    const key = String(column.key);
    const isDefaultVisible = defaultVisible.has(key);
    const isVisible = visibleKeys.has(key);
    if (isDefaultVisible !== isVisible) overrides[key] = isVisible;
  }
  return overrides;
}

export function normalizeVisibilityOverrides<Row extends object>(
  columns: readonly DataTableColumn<Row>[],
  visibility: Readonly<Record<string, boolean>>,
): Record<string, boolean> {
  return visibilityOverridesFromVisibleSet(
    columns,
    resolveVisibleKeys(columns, visibility),
  );
}

export function toggleVisibilityOverrides<Row extends object>(
  columns: readonly DataTableColumn<Row>[],
  visibility: Readonly<Record<string, boolean>>,
  key: string,
): Readonly<Record<string, boolean>> {
  const target = columns.find((column) => String(column.key) === key);
  if (!target || target.hideable === false) return visibility;
  const currentVisible = resolveVisibleKeys(columns, visibility);
  if (currentVisible.has(key) && currentVisible.size <= 1) return visibility;
  const nextVisible = new Set(currentVisible);
  if (nextVisible.has(key)) nextVisible.delete(key);
  else nextVisible.add(key);
  return visibilityOverridesFromVisibleSet(columns, nextVisible);
}

export interface FlexCandidate {
  key: string;
  flex: number;
  min: number;
}

export function allocateFlexWidths(
  candidates: readonly FlexCandidate[],
  target: number | null,
): Map<string, number> {
  const result = new Map<string, number>();
  if (candidates.length === 0) return result;
  const minTotal = candidates.reduce((sum, candidate) => sum + candidate.min, 0);
  if (target == null || !Number.isFinite(target) || target <= minTotal) {
    for (const candidate of candidates) result.set(candidate.key, candidate.min);
    return result;
  }
  let remaining = Math.floor(target);
  let active = candidates.map((candidate, index) => ({ ...candidate, index }));
  while (active.length > 0) {
    if (remaining <= 0) {
      for (const candidate of active) result.set(candidate.key, candidate.min);
      return result;
    }
    const weightSum = active.reduce((sum, candidate) => sum + candidate.flex, 0);
    const below = active.filter(
      (candidate) => (remaining * candidate.flex) / weightSum < candidate.min,
    );
    if (below.length === 0) break;
    const belowKeys = new Set(below.map((candidate) => candidate.key));
    for (const candidate of below) {
      result.set(candidate.key, candidate.min);
      remaining -= candidate.min;
    }
    active = active.filter((candidate) => !belowKeys.has(candidate.key));
  }
  if (active.length === 0) return result;
  const weightSum = active.reduce((sum, candidate) => sum + candidate.flex, 0);
  const shares = active.map((candidate) => {
    const exact = (remaining * candidate.flex) / weightSum;
    const floor = Math.floor(exact);
    return { candidate, floor, frac: exact - floor };
  });
  const total = shares.reduce((sum, share) => sum + share.floor, 0);
  let remainder = remaining - total;
  if (remainder > 0) {
    const order = [...shares].sort(
      (a, b) => b.frac - a.frac || a.candidate.index - b.candidate.index,
    );
    let cursor = 0;
    while (remainder > 0) {
      order[cursor % order.length]!.floor += 1;
      cursor += 1;
      remainder -= 1;
    }
  } else if (remainder < 0) {
    const order = [...shares].sort(
      (a, b) => a.frac - b.frac || b.candidate.index - a.candidate.index,
    );
    let cursor = 0;
    let guard = shares.length * 4 + 8;
    while (remainder < 0 && guard > 0) {
      const current = order[cursor % order.length]!;
      if (current.floor > current.candidate.min) {
        current.floor -= 1;
        remainder += 1;
      }
      cursor += 1;
      guard -= 1;
    }
  }
  for (const share of shares) result.set(share.candidate.key, share.floor);
  return result;
}

export interface ResolveTableLayoutOptions<Row extends object> {
  columns: readonly DataTableColumn<Row>[];
  widths: Readonly<Record<string, number>>;
  visibility: Readonly<Record<string, boolean>>;
  selectable: boolean;
  showIndex: boolean;
  selectionWidth?: number;
  indexWidth?: number;
  flexOverrides?: Readonly<Record<string, number>>;
  preview?: { key: string; width: number } | null;
  availableWidth?: number | null;
}

export interface TableLayout<Row extends object> {
  items: TableLayoutItem<Row>[];
  dataColumns: TableLayoutItem<Row>[];
  totalWidth: number;
  leftEdgeIndex: number;
  rightEdgeIndex: number;
  fillerIndex: number;
  visibleKeys: Set<string>;
  duplicateKeys: string[];
}

export function resolveTableLayout<Row extends object>(
  options: ResolveTableLayoutOptions<Row>,
): TableLayout<Row> {
  const visibleKeys = resolveVisibleKeys(options.columns, options.visibility);
  const selectionWidth = options.selectionWidth ?? SELECTION_COLUMN_WIDTH;
  const indexWidth = options.indexWidth ?? INDEX_COLUMN_WIDTH;
  const preview = options.preview ?? null;
  const duplicateKeys: string[] = [];
  const seenKeys = new Set<string>();

  interface PendingData {
    item: TableLayoutItem<Row>;
    flex: { weight: number; min: number } | null;
  }

  const pending: PendingData[] = [];

  for (const column of options.columns) {
    const key = String(column.key);
    if (!visibleKeys.has(key)) continue;
    if (seenKeys.has(key)) duplicateKeys.push(key);
    seenKeys.add(key);
    const pin: TableColumnFixed | null = column.fixed ?? null;
    const hasPreview =
      preview != null && preview.key === key && Number.isFinite(preview.width);
    let width: number;
    let flex: { weight: number; min: number } | null = null;
    if (isFlexColumn(column)) {
      const flexMin = resolveFlexMinWidth(column);
      if (hasPreview) {
        width = clampColumnWidth(preview.width, column.minWidth);
      } else {
        const override = options.flexOverrides?.[key];
        if (typeof override === 'number' && Number.isFinite(override)) {
          width = clampColumnWidth(override, column.minWidth);
        } else {
          width = flexMin;
          flex = { weight: column.flex as number, min: flexMin };
        }
      }
    } else if (hasPreview) {
      width = clampColumnWidth(preview.width, column.minWidth);
    } else {
      width = resolveColumnWidth(column, options.widths[key]);
    }
    pending.push({
      item: {
        kind: 'data',
        key,
        title: column.title,
        width,
        pin,
        offset: null,
        align: column.align,
        column,
        resizable: column.resizable !== false,
      },
      flex,
    });
  }

  const leadItems: TableLayoutItem<Row>[] = [];
  if (options.selectable) {
    leadItems.push({
      kind: 'select',
      key: SELECTION_COLUMN_KEY,
      title: '',
      width: selectionWidth,
      pin: 'left',
      offset: null,
      align: undefined,
      column: null,
      resizable: false,
    });
  }
  if (options.showIndex) {
    leadItems.push({
      kind: 'index',
      key: INDEX_COLUMN_KEY,
      title: '#',
      width: indexWidth,
      pin: 'left',
      offset: null,
      align: undefined,
      column: null,
      resizable: false,
    });
  }

  const flexPending = pending.filter(
    (entry): entry is PendingData & { flex: { weight: number; min: number } } =>
      entry.flex !== null,
  );
  if (flexPending.length > 0) {
    const leadTotal = leadItems.reduce((sum, item) => sum + item.width, 0);
    const fixedDataTotal = pending.reduce(
      (sum, entry) => sum + (entry.flex === null ? entry.item.width : 0),
      0,
    );
    const available =
      typeof options.availableWidth === 'number' &&
      Number.isFinite(options.availableWidth) &&
      options.availableWidth > 0
        ? Math.floor(options.availableWidth)
        : null;
    const target =
      available == null ? null : Math.max(0, available - leadTotal - fixedDataTotal);
    const allocation = allocateFlexWidths(
      flexPending.map((entry) => ({
        key: entry.item.key,
        flex: entry.flex.weight,
        min: entry.flex.min,
      })),
      target,
    );
    for (const entry of flexPending) {
      entry.item.width = allocation.get(entry.item.key) ?? entry.flex.min;
    }
  }

  const dataItems = pending.map((entry) => entry.item);
  const leftData = dataItems.filter((item) => item.pin === 'left');
  const rightData = dataItems.filter((item) => item.pin === 'right');
  const centerData = dataItems.filter((item) => item.pin === null);

  const hasRealColumns = leadItems.length > 0 || dataItems.length > 0;
  const fillerItem: TableLayoutItem<Row> = {
    kind: 'filler',
    key: FILLER_COLUMN_KEY,
    title: '',
    width: 0,
    pin: null,
    offset: null,
    align: undefined,
    column: null,
    resizable: false,
  };

  const baseItems = [...leadItems, ...leftData, ...centerData];
  const items = !hasRealColumns
    ? []
    : rightData.length > 0
      ? [...baseItems, fillerItem, ...rightData]
      : [...baseItems, fillerItem];

  let leftAcc = 0;
  for (const item of items) {
    if (item.kind === 'filler' || item.pin !== 'left') break;
    item.offset = leftAcc;
    leftAcc += item.width;
  }

  let rightAcc = 0;
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index]!;
    if (item.kind === 'filler' || item.pin !== 'right') continue;
    item.offset = rightAcc;
    rightAcc += item.width;
  }

  let leftEdgeIndex = -1;
  for (let index = 0; index < items.length; index += 1) {
    if (items[index]!.pin === 'left') leftEdgeIndex = index;
  }
  let rightEdgeIndex = -1;
  for (let index = 0; index < items.length; index += 1) {
    if (items[index]!.pin === 'right') {
      rightEdgeIndex = index;
      break;
    }
  }

  const totalWidth = items.reduce(
    (sum, item) => (item.kind === 'filler' ? sum : sum + item.width),
    0,
  );
  const fillerIndex = items.findIndex((item) => item.kind === 'filler');
  const dataColumns = items.filter((item) => item.kind === 'data');

  return {
    items,
    dataColumns,
    totalWidth,
    leftEdgeIndex,
    rightEdgeIndex,
    fillerIndex,
    visibleKeys,
    duplicateKeys,
  };
}

export type GridBorderSide = 'left' | 'right' | null;

export interface GridBorderItem {
  kind: TableItemKind;
  pin: TableColumnFixed | null;
}

export function resolveGridBorders(items: readonly GridBorderItem[]): GridBorderSide[] {
  let lastNonRight = -1;
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]!;
    if (item.kind !== 'filler' && item.pin !== 'right') lastNonRight = index;
  }
  return items.map((item, index) => {
    if (item.kind === 'filler') return null;
    if (item.pin === 'right') return index > 0 ? 'left' : null;
    return index === lastNonRight ? null : 'right';
  });
}
