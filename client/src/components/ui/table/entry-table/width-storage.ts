import { z } from 'zod';

export const ENTRY_WIDTH_STORAGE_PREFIX = 'butler.entry-table.v1:';

const storedWidthsSchema = z.object({
  v: z.literal(1),
  widths: z.record(z.string(), z.number()),
});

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

export function loadEntryWidths(
  storage: Storage | undefined,
  persistenceKey: string,
): Record<string, number> {
  if (!storage) return {};
  try {
    const raw = storage.getItem(entryWidthStorageKey(persistenceKey));
    if (!raw) return {};
    const parsed = storedWidthsSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return {};
    const widths: Record<string, number> = {};
    for (const [key, width] of Object.entries(parsed.data.widths)) {
      if (Number.isFinite(width)) widths[key] = width;
    }
    return widths;
  } catch {
    return {};
  }
}

export function saveEntryWidths(
  storage: Storage | undefined,
  persistenceKey: string,
  widths: Readonly<Record<string, number>>,
): void {
  if (!storage) return;
  try {
    const clean: Record<string, number> = {};
    for (const [key, width] of Object.entries(widths)) {
      if (Number.isFinite(width)) clean[key] = width;
    }
    storage.setItem(
      entryWidthStorageKey(persistenceKey),
      JSON.stringify({ v: 1, widths: clean }),
    );
  } catch {
    return;
  }
}
