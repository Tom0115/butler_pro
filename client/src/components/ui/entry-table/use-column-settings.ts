import { computed, shallowRef } from 'vue';
import type { EntryColumn } from './types';

// 列展示配置（配置展示列面板的数据面）：显隐 + 顺序。
// - hiddenKeys = 被隐藏列 key 集合；orderKeys = 用户排过的列 key 序（未涉及的列——如后加的列——
//   按定义顺序追加在后），有效顺序由 orderedColumns 物化
// - 持久化 butler-entry-table-cols:<key>：{ order, hidden }；兼容旧格式（纯数组 = hidden 集合），
//   加载时净化：剔除已删列与 hideable:false 恒显列，"可藏列全被藏"按无隐藏处理避免空表
// - movable:false 的列是"位置墙"：自身不可移动，其他列的顺序也不得跨越它（分段重排，见面板拖拽）
// - 隐藏/排序都只是视图层（visibleColumns 由 EntryTable 派生），行数据与合计归消费方不受影响；
//   被隐藏列的宽度覆盖值保留在列宽存储里，重新显示后原样恢复
export function useColumnSettings(options: {
  columns: () => EntryColumn[];
  persistenceKey: () => string | undefined;
  emitVisibility: (hiddenKeys: string[]) => void;
  emitOrder: (orderKeys: string[]) => void;
}) {
  const storageKey = () => {
    const key = options.persistenceKey();
    return key ? `butler-entry-table-cols:${key}` : null;
  };

  const loaded = load();
  const hiddenKeys = shallowRef<ReadonlySet<string>>(new Set(loaded.hidden));
  const orderKeys = shallowRef<readonly string[]>(loaded.order);

  function load(): { order: string[]; hidden: string[] } {
    const key = storageKey();
    if (!key) return { order: [], hidden: [] };
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return { order: [], hidden: [] };
      const parsed: unknown = JSON.parse(raw);
      const byKey = new Map(options.columns().map((c) => [c.key, c] as const));
      const takeHidden = (arr: unknown[]) =>
        arr.filter((v): v is string => {
          const col = typeof v === 'string' ? byKey.get(v) : undefined;
          return !!col && col.hideable !== false;
        });
      const takeOrder = (arr: unknown[]) => arr.filter((v): v is string => typeof v === 'string' && byKey.has(v));
      let hidden: string[];
      let order: string[];
      // 旧格式（纯数组）= hidden 集合
      if (Array.isArray(parsed)) {
        order = [];
        hidden = takeHidden(parsed);
      } else if (parsed && typeof parsed === 'object') {
        const obj = parsed as Record<string, unknown>;
        order = Array.isArray(obj.order) ? takeOrder(obj.order) : [];
        hidden = Array.isArray(obj.hidden) ? takeHidden(obj.hidden) : [];
      } else {
        return { order: [], hidden: [] };
      }
      // 兜底：可藏列全部被藏（手工改存储等非法状态）按无隐藏处理，避免渲染出空表
      const hideable = options.columns().filter((c) => c.hideable !== false);
      if (hideable.length > 0 && hideable.every((c) => hidden.includes(c.key))) hidden = [];
      return { order, hidden };
    } catch {
      // 存储不可用或内容损坏：按全显 + 定义顺序处理
      return { order: [], hidden: [] };
    }
  }

  function persist() {
    const key = storageKey();
    if (!key) return;
    try {
      // 只落当前仍存在的列（已删列的残留记录自然清理）
      const known = new Set(options.columns().map((c) => c.key));
      localStorage.setItem(
        key,
        JSON.stringify({
          order: orderKeys.value.filter((k) => known.has(k)),
          hidden: [...hiddenKeys.value].filter((k) => known.has(k)),
        }),
      );
    } catch {
      // 隐私模式/配额不足：静默降级为仅本次挂载有效
    }
  }

  // 有效顺序：orderKeys 里的列按其排序（剔除已删列），其余按定义顺序追加
  const orderedColumns = computed<EntryColumn[]>(() => {
    const defined = options.columns();
    if (orderKeys.value.length === 0) return defined;
    const byKey = new Map(defined.map((c) => [c.key, c] as const));
    const out: EntryColumn[] = [];
    for (const k of orderKeys.value) {
      const col = byKey.get(k);
      if (col) {
        out.push(col);
        byKey.delete(col.key);
      }
    }
    out.push(...defined.filter((c) => byKey.has(c.key)));
    return out;
  });

  function isHidden(key: string): boolean {
    return hiddenKeys.value.has(key);
  }

  function setHidden(next: ReadonlySet<string>) {
    hiddenKeys.value = next;
    persist();
    options.emitVisibility([...next]);
  }

  function toggleColumn(key: string) {
    const next = new Set(hiddenKeys.value);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setHidden(next);
  }

  function setOrder(next: readonly string[]) {
    const known = new Set(options.columns().map((c) => c.key));
    orderKeys.value = next.filter((k) => known.has(k));
    persist();
    options.emitOrder(orderedColumns.value.map((c) => c.key));
  }

  // 键盘微调（手柄聚焦 + Alt+↑/↓）：与相邻列交换位置；位置墙两侧不可交换
  function moveColumn(key: string, dir: -1 | 1) {
    const list = orderedColumns.value;
    const i = list.findIndex((c) => c.key === key);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    if (list[i]!.movable === false || list[j]!.movable === false) return;
    const next = [...list];
    next[i] = list[j]!;
    next[j] = list[i]!;
    setOrder(next.map((c) => c.key));
  }

  // 重置 = 恢复默认展示（全部可见 + 定义顺序）
  function resetColumns() {
    if (hiddenKeys.value.size === 0 && orderKeys.value.length === 0) return;
    hiddenKeys.value = new Set();
    orderKeys.value = [];
    persist();
    options.emitVisibility([]);
    options.emitOrder(options.columns().map((c) => c.key));
  }

  return { hiddenKeys, orderKeys, orderedColumns, isHidden, toggleColumn, setOrder, moveColumn, resetColumns };
}
