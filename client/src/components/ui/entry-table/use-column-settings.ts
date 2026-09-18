import { computed, shallowRef } from 'vue';
import { useLocalStorage } from '@vueuse/core';
import type { EntryColumn } from './types';

// 存储里的形状：{ order, hidden }；兼容旧格式（纯数组 = hidden 集合）
type StoredCols = string[] | { order?: unknown; hidden?: unknown } | null;

// 列展示配置（配置展示列面板的数据面）：显隐 + 顺序。
// - hiddenKeys = 被隐藏列 key 集合；orderKeys = 用户排过的列 key 序（未涉及的列——如后加的列——
//   按定义顺序追加在后），有效顺序由 orderedColumns 物化
// - 持久化 butler-entry-table-cols:<key> 托管给 @vueuse/core useLocalStorage（读写/配额异常/损坏
//   兜底）；未配 persistenceKey 的实例共用一个只读不写的 volatile 键（persist 有写守卫），等效
//   "仅本次挂载有效"；加载时净化：剔除已删列与 hideable:false 恒显列，"可藏列全被藏"按无隐藏处理；
//   从未定制过（无存储）按列定义 defaultHidden 的默认集展示，重置亦回到该集
// - movable:false 的列是"位置墙"：自身不可移动，其他列的顺序也不得跨越它（分段重排）——
//   面板行拖拽经 canDragTo 谓词钳制
// - 隐藏/排序都只是视图层（visibleColumns 由 EntryTable 派生），行数据与合计归消费方不受影响；
//   被隐藏列的宽度覆盖值保留在列宽存储里，重新显示后原样恢复
export function useColumnSettings(options: {
  columns: () => EntryColumn[];
  persistenceKey: () => string | undefined;
  emitVisibility: (hiddenKeys: string[]) => void;
  emitOrder: (orderKeys: string[]) => void;
}) {
  const stored = useLocalStorage<StoredCols>(
    () => `butler-entry-table-cols:${options.persistenceKey() ?? 'volatile'}`,
    null,
    {
      listenToStorageChanges: false,
      serializer: {
        // 损坏的存储内容按空处理（vueuse 不管 parse 失败的语义）
        read: (raw) => {
          try {
            return JSON.parse(raw) as StoredCols;
          } catch {
            return null;
          }
        },
        write: (value) => JSON.stringify(value),
      },
    },
  );

  // 默认隐藏集（列定义 defaultHidden；hideable:false 恒显列不参与）——首启与「重置」的展示集
  function defaultHiddenList(): string[] {
    return options.columns()
      .filter((c) => c.defaultHidden && c.hideable !== false)
      .map((c) => c.key);
  }

  // 读取净化：剔除已删列与恒显列；"可藏列全被藏"（手工改存储等非法状态）按无隐藏处理避免空表
  function sanitizeStored(): { order: string[]; hidden: string[] } {
    const parsed = stored.value;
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
      // 从未定制过（无存储/内容损坏）：按列定义的默认集展示
      return { order: [], hidden: defaultHiddenList() };
    }
    const hideable = options.columns().filter((c) => c.hideable !== false);
    if (hideable.length > 0 && hideable.every((c) => hidden.includes(c.key))) hidden = [];
    return { order, hidden };
  }

  const loaded = sanitizeStored();
  const hiddenKeys = shallowRef<ReadonlySet<string>>(new Set(loaded.hidden));
  const orderKeys = shallowRef<readonly string[]>(loaded.order);

  function persist() {
    // 未配 persistenceKey：volatile 键只读不写（等效不持久化）
    if (!options.persistenceKey()) return;
    // 只落当前仍存在的列（已删列的残留记录自然清理）
    const known = new Set(options.columns().map((c) => c.key));
    stored.value = {
      order: orderKeys.value.filter((k) => known.has(k)),
      hidden: [...hiddenKeys.value].filter((k) => known.has(k)),
    };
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

  // 拖拽落点校验（面板行拖拽的"位置墙"）：from→to 区间内不得有 movable:false 的列（分段重排）
  function canDragTo(key: string, to: number): boolean {
    const list = orderedColumns.value;
    const from = list.findIndex((c) => c.key === key);
    if (from < 0 || to < 0 || to >= list.length) return false;
    for (let i = Math.min(from, to); i < Math.max(from, to); i++) {
      if (list[i]!.movable === false) return false;
    }
    return true;
  }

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

  // 是否处于默认展示集（重置按钮禁用态的依据）：顺序未定制 且 隐藏集与 defaultHidden 一致
  const isAtDefault = computed(() => {
    const defaults = defaultHiddenList();
    return (
      orderKeys.value.length === 0 &&
      hiddenKeys.value.size === defaults.length &&
      [...hiddenKeys.value].every((k) => defaults.includes(k))
    );
  });

  // 重置 = 恢复默认展示集（defaultHidden + 定义顺序）
  function resetColumns() {
    if (isAtDefault.value) return;
    hiddenKeys.value = new Set(defaultHiddenList());
    orderKeys.value = [];
    persist();
    options.emitVisibility([...hiddenKeys.value]);
    options.emitOrder(options.columns().map((c) => c.key));
  }

  return { hiddenKeys, orderKeys, orderedColumns, isHidden, toggleColumn, setOrder, canDragTo, isAtDefault, resetColumns };
}
