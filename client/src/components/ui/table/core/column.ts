import type { VNodeChild } from 'vue';
import type { CellSortValue, ColumnAlign, ColumnFixed, SortComparator, SortFnName } from './types';

export type ColumnKeyOf<Row> = Extract<keyof Row, string> | (string & {});

export interface BaseColumn<Row extends object> {
  key: ColumnKeyOf<Row>;
  title: string;
  width?: number | string;
  lockWidth?: boolean;
  align?: ColumnAlign;
  minWidth?: number;
  fixed?: ColumnFixed;
  slot?: string;
  bleed?: boolean;
  format?: (row: Row) => string;
  weakWhen?: (row: Row) => boolean;
  resizable?: boolean;
  hideable?: boolean;
  defaultHidden?: boolean;
  movable?: boolean;
}

export interface DisplayColumn<Row extends object> extends BaseColumn<Row> {
  sorter?: boolean;
  sortValue?: (row: Row) => CellSortValue;
  sortFn?: SortFnName | SortComparator;
}

export type EntryInputMode = 'text' | 'decimal' | 'numeric';

export interface EntryColumn<Row extends object> extends BaseColumn<Row> {
  editable?: boolean;
  lockedWhen?: (row: Row) => boolean;
  placeholder?: string;
  inputMode?: EntryInputMode;
  minimalDecimal?: boolean;
  emptyDefault?: string;
  baselineBlankWhen?: (row: Row) => boolean;
  min?: number | string;
  max?: number | string;
  warnZero?: boolean;
  warnBelow?: (row: Row) => string | null;
  suggest?: SuggestConfig<unknown, Row>;
  onChange?: (row: Row, index: number) => void;
}

export interface SuggestColumn<Item = unknown> {
  key: string;
  title: string;
  width?: number | string;
  align?: ColumnAlign;
  secondary?: (item: Item) => string;
  render?(item: Item): VNodeChild | string;
}

export interface SuggestConfig<Item = unknown, Row extends object = never> {
  search(keyword: string, row: Row, index: number): Item[] | Promise<Item[]>;
  render?(item: Item): VNodeChild;
  itemKey?(item: Item): string;
  onPick(item: Item, row: Row, index: number): void;
  pickJumpTo?: string;
  columns?: SuggestColumn<Item>[];
  minLength?: number;
  debounce?: number;
  width?: number;
  emptyText?: string;
  openOnActivate?: boolean;
  activateOnBaseline?: boolean;
  noInitialHighlight?: boolean;
}

export function defineSuggest<Item, Row extends object>(config: SuggestConfig<Item, Row>): SuggestConfig<Item, Row> {
  return config;
}
