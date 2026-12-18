import { z } from 'zod';

export interface PersistedTableLayout {
  v: 1;
  widths: Record<string, number>;
  order: string[];
  visibility: Record<string, boolean>;
}

const persistedLayoutSchema = z.object({
  v: z.literal(1),
  widths: z.record(z.string(), z.number()),
  order: z.array(z.string()),
  visibility: z.record(z.string(), z.boolean()),
});

export const TABLE_STORAGE_PREFIX = 'butler.table.v1:';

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

export function loadTableLayout(storage: Storage | undefined, persistenceKey: string): PersistedTableLayout | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(tableStorageKey(persistenceKey));
    if (!raw) return null;
    const parsed = persistedLayoutSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function saveTableLayout(storage: Storage | undefined, persistenceKey: string, layout: PersistedTableLayout): void {
  if (!storage) return;
  try {
    storage.setItem(tableStorageKey(persistenceKey), JSON.stringify(layout));
  } catch {
    return;
  }
}

export function clearTableLayout(storage: Storage | undefined, persistenceKey: string): void {
  if (!storage) return;
  try {
    storage.removeItem(tableStorageKey(persistenceKey));
  } catch {
    return;
  }
}
