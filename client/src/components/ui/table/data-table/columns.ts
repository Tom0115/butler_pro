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

export function emptyTableState(): TablePersistedState {
  return { widths: {}, visibility: {} };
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

export interface ResolveTableLayoutOptions<Row extends object> {
  columns: readonly DataTableColumn<Row>[];
  widths: Readonly<Record<string, number>>;
  visibility: Readonly<Record<string, boolean>>;
  selectable: boolean;
  showIndex: boolean;
  selectionWidth?: number;
  indexWidth?: number;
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

  const dataItems: TableLayoutItem<Row>[] = [];
  const duplicateKeys: string[] = [];
  const seenKeys = new Set<string>();

  for (const column of options.columns) {
    const key = String(column.key);
    if (!visibleKeys.has(key)) continue;
    if (seenKeys.has(key)) duplicateKeys.push(key);
    seenKeys.add(key);
    const pin: TableColumnFixed | null = column.fixed ?? null;
    dataItems.push({
      kind: 'data',
      key,
      title: column.title,
      width: resolveColumnWidth(column, options.widths[key]),
      pin,
      offset: null,
      align: column.align,
      column,
      resizable: column.resizable !== false,
    });
  }

  const leftData = dataItems.filter((item) => item.pin === 'left');
  const rightData = dataItems.filter((item) => item.pin === 'right');
  const centerData = dataItems.filter((item) => item.pin === null);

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
