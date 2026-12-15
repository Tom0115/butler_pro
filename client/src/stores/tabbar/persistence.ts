import type { TabRecord } from './model';

export const TABBAR_STORAGE_KEY = 'butler-tabbar';
const TABBAR_STORAGE_VERSION = 1;

export interface TabbarStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function browserTabbarStorage(): TabbarStorage | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage;
  } catch {
    return null;
  }
}

interface StoredEnvelope {
  v: number;
  tabs: unknown;
}

function isTabRecord(value: unknown): value is TabRecord {
  if (value == null || typeof value !== 'object') return false;
  const record = value as Partial<TabRecord>;
  return (
    typeof record.fullPath === 'string' &&
    typeof record.cacheName === 'string' &&
    typeof record.title === 'string' &&
    typeof record.affix === 'boolean'
  );
}

export function loadTabs(storage: TabbarStorage): TabRecord[] | null {
  let raw: string | null;
  try {
    raw = storage.getItem(TABBAR_STORAGE_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  let envelope: StoredEnvelope;
  try {
    envelope = JSON.parse(raw) as StoredEnvelope;
  } catch {
    return null;
  }
  if (envelope?.v !== TABBAR_STORAGE_VERSION || !Array.isArray(envelope.tabs)) return null;
  if (!envelope.tabs.every(isTabRecord)) return null;
  return envelope.tabs;
}

export function saveTabs(storage: TabbarStorage, tabs: readonly TabRecord[]): void {
  const envelope: StoredEnvelope = { v: TABBAR_STORAGE_VERSION, tabs };
  try {
    storage.setItem(TABBAR_STORAGE_KEY, JSON.stringify(envelope));
  } catch {
    return;
  }
}
