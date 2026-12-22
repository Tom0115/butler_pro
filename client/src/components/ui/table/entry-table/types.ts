import type { VNodeChild } from 'vue';
import type { DataTableColumn } from '../data-table/types';

export type EntryAlign = 'left' | 'center' | 'right';

export type EntryFixed = 'left' | 'right';

export type EntryInputMode = 'text' | 'decimal';

export type EntryColumnKey<Row> = Extract<keyof Row, string> | (string & {});

export type EntryRowKey<Row> = Extract<keyof Row, string> | ((row: Row) => string);

export interface EntrySuggestColumn<Item = unknown> {
  key: string;
  title: string;
  width?: number | string;
  flex?: number;
  minWidth?: number;
  resizable?: boolean;
  align?: EntryAlign;
  secondary?(item: Item): string;
  render?(item: Item): VNodeChild | string;
}

export interface EntrySuggestPickContext<Row extends object> {
  row: Row;
  rowKey: string;
  columnKey: string;
}

export interface EntrySuggestPickFocus {
  rowKey: string;
  columnKey: string;
}

export interface EntrySuggestSearchContext<Row extends object> {
  row: Row;
  rowKey: string;
  columnKey: string;
}

export type EntrySuggestSelectionMode = 'single' | 'multiple';

export type EntrySuggestSelectionCapability = EntrySuggestSelectionMode | 'both';

interface EntrySuggestBaseConfig<Item, Row extends object> {
  search(keyword: string, ctx: EntrySuggestSearchContext<Row>): Item[] | Promise<Item[]>;
  render?(item: Item): VNodeChild;
  itemKey?(item: Item): string;
  columns?: EntrySuggestColumn<Item>[];
  minLength?: number;
  debounce?: number;
  width?: number;
  persistenceKey?: string;
  emptyText?: string;
  openOnActivate?: boolean;
  noInitialHighlight?: boolean;
}

export type EntrySuggestConfig<Item = unknown, Row extends object = never> =
  | (EntrySuggestBaseConfig<Item, Row> & {
      selectionMode?: 'single';
      defaultMode?: 'single';
      onPick(item: Item, ctx: EntrySuggestPickContext<Row>): void;
      onPickMany?: never;
      pickJumpTo?: string;
    })
  | (EntrySuggestBaseConfig<Item, Row> & {
      selectionMode: 'multiple';
      defaultMode?: 'multiple';
      itemKey(item: Item): string;
      onPickMany(items: Item[], ctx: EntrySuggestPickContext<Row>): EntrySuggestPickFocus | void;
      onPick?: never;
      pickJumpTo?: never;
    })
  | (EntrySuggestBaseConfig<Item, Row> & {
      selectionMode: 'both';
      defaultMode?: EntrySuggestSelectionMode;
      itemKey(item: Item): string;
      onPick(item: Item, ctx: EntrySuggestPickContext<Row>): void;
      onPickMany(items: Item[], ctx: EntrySuggestPickContext<Row>): EntrySuggestPickFocus | void;
      pickJumpTo?: string;
    });

export interface EntrySuggestModeConfig {
  single: boolean;
  multiple: boolean;
  switchable: boolean;
  defaultMode: EntrySuggestSelectionMode;
}

export function resolveSuggestModeConfig(
  source:
    | {
        selectionMode?: EntrySuggestSelectionCapability;
        defaultMode?: EntrySuggestSelectionMode;
      }
    | null
    | undefined,
): EntrySuggestModeConfig {
  if (source?.selectionMode === 'multiple') {
    return { single: false, multiple: true, switchable: false, defaultMode: 'multiple' };
  }
  if (source?.selectionMode === 'both') {
    return {
      single: true,
      multiple: true,
      switchable: true,
      defaultMode: source.defaultMode === 'multiple' ? 'multiple' : 'single',
    };
  }
  return { single: true, multiple: false, switchable: false, defaultMode: 'single' };
}

export interface EntryColumn<Row extends object> extends DataTableColumn<Row> {
  key: EntryColumnKey<Row>;
  title: string;
  editable?: boolean;
  inputMode?: EntryInputMode;
  placeholder?: string;
  minimalDecimal?: boolean;
  emptyDefault?: string;
  min?: number | string;
  max?: number | string;
  blankWhen?: (row: Row) => boolean;
  warnZero?: boolean;
  warnBelow?: (row: Row) => string | null;
  lockedWhen?: (row: Row) => boolean;
  lockedHint?: string | ((row: Row) => string);
  suggest?: EntrySuggestConfig<unknown, Row>;
}

export interface EntryCellError {
  rowKey: string;
  key: string;
  message?: string;
}

export interface EntryActiveCell {
  rowKey: string;
  key: string;
}

export function defineSuggest<Item, Row extends object>(
  config: EntrySuggestConfig<Item, Row>,
): EntrySuggestConfig<Item, Row> {
  const mode = config.selectionMode;
  if (mode === 'multiple' || mode === 'both') {
    if (typeof config.itemKey !== 'function') {
      console.error('[suggest] 支持多选时必须提供 itemKey');
    }
    if (typeof config.onPickMany !== 'function') {
      console.error('[suggest] 支持多选时必须提供 onPickMany');
    }
  }
  if (mode !== 'multiple') {
    if (typeof config.onPick !== 'function') {
      console.error('[suggest] 支持单选时必须提供 onPick');
    }
  }
  return config;
}
