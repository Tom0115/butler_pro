import {
  normalizeEntity,
  pinnedFirst,
  tabMetaOf,
  type TabRecord,
  type TabRouteInput,
} from './model';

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
    const meta = tabMetaOf(resolved);
    const gone = resolved.matched?.length === 0 || resolved.fullPath !== record.fullPath;
    if (gone || !meta.cacheName || meta.hidden) {
      changed = true;
      continue;
    }
    if (seenPaths.has(record.fullPath) || (meta.tabKey !== undefined && seenKeys.has(meta.tabKey))) {
      changed = true;
      continue;
    }
    seenPaths.add(record.fullPath);
    if (meta.tabKey !== undefined) seenKeys.add(meta.tabKey);
    const entity = normalizeEntity(record.entity);
    if (
      record.cacheName !== meta.cacheName ||
      record.title !== meta.title ||
      record.tabKey !== meta.tabKey ||
      record.affix !== meta.affix ||
      record.entity !== entity
    ) {
      changed = true;
    }
    tabs.push({
      fullPath: record.fullPath,
      cacheName: meta.cacheName,
      title: meta.title,
      affix: meta.affix,
      ...(meta.tabKey !== undefined ? { tabKey: meta.tabKey } : {}),
      ...(entity !== undefined ? { entity } : {}),
    });
  }
  const ordered = pinnedFirst(tabs);
  const reordered = ordered.some((tab, index) => tab !== tabs[index]);
  return { tabs: ordered, changed: changed || reordered };
}
