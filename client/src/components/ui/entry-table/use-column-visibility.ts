import { shallowRef } from 'vue';
import type { EntryColumn } from './types';

// 列显隐（配置展示列面板的数据面，不碰渲染）：
// - hiddenKeys = 被隐藏列的 key 集合，整体替换以触发 visibleColumns 重算；按 persistenceKey 落
//   localStorage（butler-entry-table-cols:<key>，与列宽 key 分离——不改旧 key 数据形态，存量零迁移）
// - 加载时净化：剔除已删除列与消费方声明恒显（hideable:false）的列；可藏列全部被藏（手工改存储等
//   非法状态）按无隐藏处理，避免渲染出空表
// - 隐藏只是视图层过滤（visibleColumns 由 EntryTable 派生），行数据与合计归消费方不受影响；
//   被隐藏列的宽度覆盖值保留在列宽存储里，重新显示后原样恢复
export function useColumnVisibility(options: {
  columns: () => EntryColumn[];
  persistenceKey: () => string | undefined;
  emit: (hiddenKeys: string[]) => void;
}) {
  const storageKey = () => {
    const key = options.persistenceKey();
    return key ? `butler-entry-table-cols:${key}` : null;
  };

  const hiddenKeys = shallowRef<ReadonlySet<string>>(loadHidden());

  function loadHidden(): Set<string> {
    const key = storageKey();
    if (!key) return new Set();
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return new Set();
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return new Set();
      const byKey = new Map(options.columns().map((c) => [c.key, c] as const));
      const stored = parsed.filter((v): v is string => {
        const col = typeof v === 'string' ? byKey.get(v) : undefined;
        return !!col && col.hideable !== false;
      });
      const hideable = options.columns().filter((c) => c.hideable !== false);
      if (hideable.length > 0 && hideable.every((c) => stored.includes(c.key))) return new Set();
      return new Set(stored);
    } catch {
      // 存储不可用或内容损坏：按全显处理
      return new Set();
    }
  }

  function persist() {
    const key = storageKey();
    if (!key) return;
    try {
      // 只落当前仍存在的列（已删列的残留记录自然清理）
      const known = new Set(options.columns().map((c) => c.key));
      localStorage.setItem(key, JSON.stringify([...hiddenKeys.value].filter((k) => known.has(k))));
    } catch {
      // 隐私模式/配额不足：静默降级为仅本次挂载有效
    }
  }

  function isHidden(key: string): boolean {
    return hiddenKeys.value.has(key);
  }

  function setHidden(next: ReadonlySet<string>) {
    hiddenKeys.value = next;
    persist();
    options.emit([...next]);
  }

  function toggleColumn(key: string) {
    const next = new Set(hiddenKeys.value);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setHidden(next);
  }

  function resetColumns() {
    if (hiddenKeys.value.size === 0) return;
    setHidden(new Set());
  }

  return { hiddenKeys, isHidden, toggleColumn, resetColumns };
}
