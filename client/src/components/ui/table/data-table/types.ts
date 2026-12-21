export type TableColumnAlign = 'left' | 'center' | 'right';

export type TableColumnFixed = 'left' | 'right';

export type DataTableRowKey<Row extends object> =
  | Extract<keyof Row, string>
  | ((row: Row) => string);

export interface DataTableColumn<Row extends object> {
  key: Extract<keyof Row, string> | (string & {});
  title: string;
  width?: number;
  minWidth?: number;
  flex?: number;
  align?: TableColumnAlign;
  fixed?: TableColumnFixed;
  slot?: string;
  format?: (row: Row) => string;
  resizable?: boolean;
  hideable?: boolean;
  defaultHidden?: boolean;
}

export interface DataTableVisibleColumn {
  key: string;
  title: string;
}

export interface TablePersistedState {
  widths: Record<string, number>;
  visibility: Record<string, boolean>;
  flexOverrides: Record<string, number>;
}

export interface DataTablePanelColumn {
  key: string;
  title: string;
  visible: boolean;
  hideable: boolean;
}

export type TableItemKind = 'select' | 'index' | 'data' | 'filler';

export interface TableLayoutItem<Row extends object> {
  kind: TableItemKind;
  key: string;
  title: string;
  width: number;
  pin: TableColumnFixed | null;
  offset: number | null;
  align: TableColumnAlign | undefined;
  column: DataTableColumn<Row> | null;
  resizable: boolean;
}

export interface TableActiveCell {
  rowKey: string;
  columnKey: string;
}
