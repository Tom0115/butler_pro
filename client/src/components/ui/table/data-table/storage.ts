import { z } from 'zod';
import { clampColumnWidth, emptyTableState } from './columns';
import type { DataTableColumn, TablePersistedState } from './types';

export const TABLE_STORAGE_PREFIX = 'butler.table.v2:';

const storedStateSchema = z.object({
  v: z.literal(2),
  widths: z.record(z.string(), z.number()),
  visibility: z.record(z.string(), z.boolean()),
});

export function tableStorageKey(persistenceKey: string): string {
  return TABLE_STORAGE_PREFIX + persistenceKey;
}

export function resolveStorage(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

export function loadTableState(
  storage: Storage | undefined,
  persistenceKey: string,
): TablePersistedState {
  if (!storage) return emptyTableState();
  try {
    const raw = storage.getItem(tableStorageKey(persistenceKey));
    if (!raw) return emptyTableState();
    const parsed = storedStateSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return emptyTableState();
    return { widths: { ...parsed.data.widths }, visibility: { ...parsed.data.visibility } };
  } catch {
    return emptyTableState();
  }
}

export function saveTableState(
  storage: Storage | undefined,
  persistenceKey: string,
  state: TablePersistedState,
): void {
  if (!storage) return;
  try {
    storage.setItem(
      tableStorageKey(persistenceKey),
      JSON.stringify({ v: 2, widths: state.widths, visibility: state.visibility }),
    );
  } catch {
    return;
  }
}

export function clearTableState(storage: Storage | undefined, persistenceKey: string): void {
  if (!storage) return;
  try {
    storage.removeItem(tableStorageKey(persistenceKey));
  } catch {
    return;
  }
}

export function sanitizeTableState<Row extends object>(
  state: TablePersistedState,
  columns: readonly DataTableColumn<Row>[],
): TablePersistedState {
  const widths: Record<string, number> = {};
  const visibility: Record<string, boolean> = {};
  for (const column of columns) {
    const key = String(column.key);
    const persistedWidth = state.widths[key];
    if (typeof persistedWidth === 'number' && Number.isFinite(persistedWidth)) {
      widths[key] = clampColumnWidth(persistedWidth, column.minWidth);
    }
    if (column.hideable === false) continue;
    const persistedVisible = state.visibility[key];
    if (typeof persistedVisible === 'boolean') visibility[key] = persistedVisible;
  }
  return { widths, visibility };
}
