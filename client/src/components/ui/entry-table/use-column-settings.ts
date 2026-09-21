import { computed, shallowRef } from 'vue';
import { useLocalStorage } from '@vueuse/core';
import type { EntryColumn } from './types';

// 存储里的形状：{ order, hidden }。2026-09-21 起不再兼容旧纯数组格式（2026-09-18 引入 order 前的
// 中间形态）——残留旧格式按从未定制处理，列展示回默认集，业务数据无损
type StoredCols = { order?: unknown; hidden?: unknown } | null;

// 列展示配置（配置展示列面板的数据面）：显隐 + 顺序。
// - hiddenKeys = 被隐藏列 key 集合；orderKeys = 用户排过的列 key 序（未涉及的列——如后加的列——
//   按定义顺序追加在后），有效顺序由 orderedColumns 物化
// - 持久化 butler-entry-table-cols:<key> 托管给 @vueuse/core useLocalStorage（读写/配额异常/损坏
//   兜底）；未配 persistenceKey 的实例共用一个只读不写的 volatile 键（persist 有写守卫），等效
//   "仅本次挂载有效"；加载时净化：剔除已删列与 hideable:false 恒显列，"可藏列全被藏"按无隐藏处理；
//   从未定制过（无存储/无法识别的形状）按列定义 defaultHidden 的默认集展示，重置亦回到该集
// - movable:false 的列是"位置墙"：自身不可移动，其他列的顺序也不得跨越它（分段重排）——
//   面板行拖拽的落点校验随面板组件（ColumnSettingsPanel.canDragTo）
// - 隐藏/排序都只是视图层（visibleColumns 由 EntryTable 派生），行数据与合计归消费方不受影响；
//   被隐藏列的宽度覆盖值保留在列宽存储里，重新显示后原样恢复
// - 已知限制：列定义须静态同步传入（当前消费方 POS/演示页均如此）；未来若有动态换列场景需补
//   "列定义变化后重净化"——视图层已由 orderedColumns 的过滤兜住，残留 key 无害且 persist 落盘自清理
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

  // 当前列定义的 key 集合（persist 落盘过滤与 setOrder 净化共用）
  function knownKeys(): Set<string> {
    return new Set(options.columns().map((c) => c.key));
  }

  // 默认隐藏集（列定义 defaultHidden；hideable:false 恒显列不参与）——首启与「重置」的展示集
  function defaultHiddenList(): string[] {
    return options.columns()
      .filter((c) => c.defaultHidden && c.hideable !== false)
      .map((c) => c.key);
  }

  // 归一：把存储内容折成 { order, hidden } 字段数组。合法形状只有对象（字段缺失按空数组），
  // 其余（null / 数组 / 原始值，含旧纯数组格式）视为从未定制返回 null——数组 typeof === 'object'，
  // 须显式排除，否则会错误落进对象分支得到"空隐藏集"而非"默认集"
  function normalizeStored(): { order: unknown[]; hidden: unknown[] } | null {
    const parsed = stored.value;
    if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') return null;
    const obj = parsed as Record<string, unknown>;
    return {
      order: Array.isArray(obj.order) ? obj.order : [],
      hidden: Array.isArray(obj.hidden) ? obj.hidden : [],
    };
  }

  // 读取净化：剔除已删列与恒显列；"可藏列全被藏"（手工改存储等非法状态）按无隐藏处理避免空表
  function sanitizeStored(): { order: string[]; hidden: string[] } {
    const parsed = normalizeStored();
    if (!parsed) return { order: [], hidden: defaultHiddenList() };
    const byKey = new Map(options.columns().map((c) => [c.key, c] as const));
    const takeHidden = (arr: unknown[]) =>
      arr.filter((v): v is string => {
        const col = typeof v === 'string' ? byKey.get(v) : undefined;
        return !!col && col.hideable !== false;
      });
    const takeOrder = (arr: unknown[]) =>
      arr.filter((v): v is string => typeof v === 'string' && byKey.has(v));
    const hidden = takeHidden(parsed.hidden);
    const hideable = options.columns().filter((c) => c.hideable !== false);
    const allHidden = hideable.length > 0 && hideable.every((c) => hidden.includes(c.key));
    return { order: takeOrder(parsed.order), hidden: allHidden ? [] : hidden };
  }

  const loaded = sanitizeStored();
  const hiddenKeys = shallowRef<ReadonlySet<string>>(new Set(loaded.hidden));
  const orderKeys = shallowRef<readonly string[]>(loaded.order);

  function persist() {
    // 未配 persistenceKey：volatile 键只读不写（等效不持久化）
    if (!options.persistenceKey()) return;
    // 只落当前仍存在的列（已删列的残留记录自然清理）
    const known = knownKeys();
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
    const orderedKeys = orderKeys.value.filter((k) => byKey.has(k));
    const orderedSet = new Set(orderedKeys);
    return [
      ...orderedKeys.map((k) => byKey.get(k)!),
      ...defined.filter((c) => !orderedSet.has(c.key)),
    ];
  });

  function setHidden(next: ReadonlySet<string>) {
    hiddenKeys.value = next;
    persist();
    options.emitVisibility([...next]);
  }

  // 勾选/取消勾选某列（显隐即时生效）。数据面兜底：取消勾选会藏掉最后一个可藏列时拒绝——
  // 与面板"唯一可见列禁用勾选"同一语义，防绕过视图层的编程调用把表格藏空
  function toggleColumn(key: string) {
    const next = new Set(hiddenKeys.value);
    if (next.has(key)) {
      next.delete(key);
      const hideable = options.columns().filter((c) => c.hideable !== false);
      if (hideable.length > 0 && hideable.every((c) => next.has(c.key))) return;
    } else {
      next.add(key);
    }
    setHidden(next);
  }

  function setOrder(next: readonly string[]) {
    const known = knownKeys();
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

  return { hiddenKeys, orderedColumns, toggleColumn, setOrder, isAtDefault, resetColumns };
}
