import type { ColumnOrderState, ColumnSizingState, ColumnVisibilityState } from '@tanstack/vue-table';
import type { ProColumn } from './types';

// 列宽 / 显隐 / 顺序持久化（纯函数，无 Vue/DOM 依赖）：
// - 落盘 key 沿用历史命名空间（老 EntryTable 用户数据零丢失）：
//   `${STORAGE_NS}-widths:${persistenceKey}` 与 `${STORAGE_NS}-cols:${persistenceKey}`
// - cols 存储形状 { order: string[], hidden: string[] }（沿用 EntryTable/table-kernel 时代的
//   落盘格式，老用户数据零丢失）
// - 读取净化：剔除已删列与恒显列、"可藏列全被藏"按无隐藏处理（防空表）；宽只收正数
// - 未配 persistenceKey 仅内存（volatile 键只读不写）
export const STORAGE_NS = 'butler-entry-table';

type StoredCols = { order?: unknown; hidden?: unknown } | null;

function readJson<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') as T;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 隐私模式/配额满：静默放弃持久化（当次会话内仍生效）
  }
}

function widthsKey(persistenceKey?: string) {
  return `${STORAGE_NS}-widths:${persistenceKey ?? 'volatile'}`;
}

function colsKey(persistenceKey?: string) {
  return `${STORAGE_NS}-cols:${persistenceKey ?? 'volatile'}`;
}

// 默认隐藏集（列定义 defaultHidden；hideable:false 恒显列不参与）——首启与「重置」的展示集
export function defaultHiddenList(columns: ProColumn[]): string[] {
  return columns.filter((c) => c.defaultHidden && c.hideable !== false).map((c) => c.key);
}

// 读取净化（cols）：合法形状只有对象（字段缺失按空数组），其余（null/数组/原始值，含旧纯
// 数组格式）视为从未定制返回 null——数组 typeof === 'object' 须显式排除，否则会错误落进
// 对象分支得到"空隐藏集"而非"默认集"
function loadCols(persistenceKey: string | undefined, columns: ProColumn[]): { order: string[]; hidden: string[] } | null {
  if (!persistenceKey) return null;
  const parsed = readJson<StoredCols>(colsKey(persistenceKey));
  if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') return null;
  const byKey = new Map(columns.map((c) => [c.key, c] as const));
  const takeHidden = (arr: unknown) =>
    (Array.isArray(arr) ? arr : []).filter((v): v is string => {
      const col = typeof v === 'string' ? byKey.get(v) : undefined;
      return !!col && col.hideable !== false;
    });
  const takeOrder = (arr: unknown) =>
    (Array.isArray(arr) ? arr : []).filter((v): v is string => typeof v === 'string' && byKey.has(v));
  const hidden = takeHidden(parsed.hidden);
  const hideable = columns.filter((c) => c.hideable !== false);
  const allHidden = hideable.length > 0 && hideable.every((c) => hidden.includes(c.key));
  return { order: takeOrder(parsed.order), hidden: allHidden ? [] : hidden };
}

// 引擎初始状态（挂载时一次性读取）：列宽覆盖值 + 显隐 + 顺序
export function loadColumnState(
  persistenceKey: string | undefined,
  columns: ProColumn[],
): {
  columnSizing: ColumnSizingState;
  columnVisibility: ColumnVisibilityState;
  columnOrder: ColumnOrderState;
} {
  // 列宽：只收正数（损坏内容按空处理）
  const columnSizing: ColumnSizingState = {};
  if (persistenceKey) {
    const raw = readJson<Record<string, unknown>>(widthsKey(persistenceKey));
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const [k, v] of Object.entries(raw)) {
        if (typeof v === 'number' && v > 0) columnSizing[k] = v;
      }
    }
  }
  const stored = loadCols(persistenceKey, columns);
  const hidden = stored?.hidden ?? defaultHiddenList(columns);
  const columnVisibility: ColumnVisibilityState = {};
  for (const key of hidden) columnVisibility[key] = false;
  return { columnSizing, columnVisibility, columnOrder: stored?.order ?? [] };
}

// 是否处于默认展示集（面板「重置」按钮禁用态的依据）：顺序未定制 且 隐藏集与 defaultHidden 一致
export function isColumnsAtDefault(
  order: ColumnOrderState,
  visibility: ColumnVisibilityState,
  columns: ProColumn[],
): boolean {
  const defaults = defaultHiddenList(columns);
  const hidden = Object.keys(visibility).filter((k) => visibility[k] === false);
  return (
    order.length === 0 &&
    hidden.length === defaults.length &&
    hidden.every((k) => defaults.includes(k))
  );
}

// 落盘（只写当前仍存在的列，已删列的残留记录自然清理；未配 persistenceKey 不写）
export function saveColumnWidths(persistenceKey: string | undefined, sizing: ColumnSizingState, columns: ProColumn[]) {
  if (!persistenceKey) return;
  const known = new Set(columns.map((c) => c.key));
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(sizing)) {
    if (known.has(k) && typeof v === 'number' && v > 0) out[k] = v;
  }
  writeJson(widthsKey(persistenceKey), out);
}

export function saveColumnSettings(
  persistenceKey: string | undefined,
  order: ColumnOrderState,
  visibility: ColumnVisibilityState,
  columns: ProColumn[],
) {
  if (!persistenceKey) return;
  const known = new Set(columns.map((c) => c.key));
  const hidden = Object.keys(visibility).filter((k) => visibility[k] === false && known.has(k));
  writeJson(colsKey(persistenceKey), {
    order: order.filter((k) => known.has(k)),
    hidden,
  });
}
