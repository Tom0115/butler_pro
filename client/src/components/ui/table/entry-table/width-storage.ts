import { z } from 'zod';
import { clampColumnWidth, isFlexColumn } from '../data-table/columns';
import type { EntryColumn } from './types';

export const ENTRY_WIDTH_STORAGE_PREFIX = 'butler.entry-table.v1:';

const storedStateSchema = z.object({
  v: z.literal(1),
  widths: z.record(z.string(), z.number()),
  flexOverrides: z.record(z.string(), z.number()).optional(),
});

export interface EntryWidthState {
  widths: Record<string, number>;
  flexOverrides: Record<string, number>;
}

export function emptyEntryWidthState(): EntryWidthState {
  return { widths: {}, flexOverrides: {} };
}

export function entryWidthStorageKey(persistenceKey: string): string {
  return ENTRY_WIDTH_STORAGE_PREFIX + persistenceKey;
}

export function resolveStorage(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

function finiteRecord(input: Readonly<Record<string, number>> | undefined): Record<string, number> {
  const result: Record<string, number> = {};
  for (const [key, width] of Object.entries(input ?? {})) {
    if (Number.isFinite(width)) result[key] = width;
  }
  return result;
}

export function loadEntryWidthState(
  storage: Storage | undefined,
  persistenceKey: string,
): EntryWidthState {
  if (!storage) return emptyEntryWidthState();
  try {
    const raw = storage.getItem(entryWidthStorageKey(persistenceKey));
    if (!raw) return emptyEntryWidthState();
    const parsed = storedStateSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return emptyEntryWidthState();
    return {
      widths: finiteRecord(parsed.data.widths),
      flexOverrides: finiteRecord(parsed.data.flexOverrides),
    };
  } catch {
    return emptyEntryWidthState();
  }
}

export function sanitizeEntryWidthState<Row extends object>(
  state: EntryWidthState,
  columns: readonly EntryColumn<Row>[],
): EntryWidthState {
  const columnsMap = new Map(
    columns.map((column) => [String(column.key), column] as const),
  );
  const widths: Record<string, number> = {};
  const flexOverrides: Record<string, number> = {};
  for (const [key, width] of Object.entries(state.widths ?? {})) {
    if (!Number.isFinite(width)) continue;
    const column = columnsMap.get(key);
    if (column) {
      if (!isFlexColumn(column)) widths[key] = clampColumnWidth(width, column.minWidth);
    } else {
      widths[key] = clampColumnWidth(width);
    }
  }
  for (const [key, width] of Object.entries(state.flexOverrides ?? {})) {
    if (!Number.isFinite(width)) continue;
    const column = columnsMap.get(key);
    if (column) {
      if (isFlexColumn(column)) {
        flexOverrides[key] = clampColumnWidth(width, column.minWidth);
      }
    } else {
      flexOverrides[key] = clampColumnWidth(width);
    }
  }
  return { widths, flexOverrides };
}

export function saveEntryWidthState(
  storage: Storage | undefined,
  persistenceKey: string,
  state: EntryWidthState,
): void {
  if (!storage) return;
  try {
    storage.setItem(
      entryWidthStorageKey(persistenceKey),
      JSON.stringify({
        v: 1,
        widths: finiteRecord(state.widths),
        flexOverrides: finiteRecord(state.flexOverrides),
      }),
    );
  } catch {
    return;
  }
}

export function clearEntryWidthState(
  storage: Storage | undefined,
  persistenceKey: string,
): void {
  if (!storage) return;
  try {
    storage.removeItem(entryWidthStorageKey(persistenceKey));
  } catch {
    return;
  }
}
