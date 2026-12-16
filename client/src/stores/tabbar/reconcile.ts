import { cacheNameOf, type TabRecord, type TabRouteInput } from './model';

export type { TabRouteInput };

export interface ReconcileResult {
  tabs: TabRecord[];
  changed: boolean;
}

export function reconcileTabRecords(
  records: readonly TabRecord[],
  resolve: (fullPath: string) => TabRouteInput,
): ReconcileResult {
  const tabs: TabRecord[] = [];
  const seenPaths = new Set<string>();
  const seenKeys = new Set<string>();
  let changed = false;
  for (const record of records) {
    const resolved = resolve(record.fullPath);
    const cacheName = cacheNameOf(resolved);
    const gone = resolved.matched?.length === 0 || resolved.fullPath !== record.fullPath;
    if (gone || !cacheName || resolved.meta.hideTab) {
      changed = true;
      continue;
    }
    const tabKey = resolved.meta.tabKey;
    if (seenPaths.has(record.fullPath) || (tabKey != null && seenKeys.has(tabKey))) {
      changed = true;
      continue;
    }
    seenPaths.add(record.fullPath);
    if (tabKey != null) seenKeys.add(tabKey);
    const title = resolved.meta.title ?? cacheName;
    const affix = resolved.meta.affix === true;
    const entity = typeof record.entity === 'string' && record.entity.trim() !== '' ? record.entity.trim() : undefined;
    if (
      record.cacheName !== cacheName ||
      record.title !== title ||
      record.tabKey !== tabKey ||
      record.affix !== affix ||
      record.entity !== entity
    ) {
      changed = true;
    }
    tabs.push({
      fullPath: record.fullPath,
      cacheName,
      title,
      affix,
      ...(tabKey != null ? { tabKey } : {}),
      ...(entity != null ? { entity } : {}),
    });
  }
  return { tabs, changed };
}
