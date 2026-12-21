import type { EntryAlign, EntrySuggestColumn } from './types';
import { preferredColumnWidth, resolveColumnMinWidth } from './suggest-layout';

export interface SuggestSlotColumn<Item = unknown> {
  column: EntrySuggestColumn<Item>;
  slot: string;
}

export interface SuggestTableColumn {
  key: string;
  title: string;
  align: EntryAlign | undefined;
  flex: number;
  minWidth: number;
  slot: string;
  resizable: boolean;
  hideable: boolean;
}

export interface SuggestTableColumnPlan<Item = unknown> {
  slotColumns: SuggestSlotColumn<Item>[];
  columns: SuggestTableColumn[];
}

export function buildSuggestTableColumns<Item = unknown>(
  columns: readonly EntrySuggestColumn<Item>[],
): SuggestTableColumnPlan<Item> {
  const slotColumns = columns.map((column, index) => ({
    column,
    slot: `sg-cell-${index}`,
  }));
  const tableColumns = slotColumns.map(({ column, slot }) => ({
    key: column.key,
    title: column.title,
    align: column.align,
    flex: preferredColumnWidth(column.width),
    minWidth: resolveColumnMinWidth(column.minWidth),
    slot,
    resizable: column.resizable !== false,
    hideable: false,
  }));
  return { slotColumns, columns: tableColumns };
}

function stableHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function resolveSuggestPersistenceKey(
  columns: readonly EntrySuggestColumn[],
  configuredKey?: string,
): string {
  const trimmed = configuredKey?.trim() ?? '';
  if (trimmed !== '') return `suggest.${trimmed}`;
  const signature = columns
    .map((column) =>
      [
        column.key,
        resolveColumnMinWidth(column.minWidth),
        column.resizable === false ? '0' : '1',
      ].join(':'),
    )
    .join('\u001f');
  return `suggest.auto.${stableHash(signature)}`;
}
