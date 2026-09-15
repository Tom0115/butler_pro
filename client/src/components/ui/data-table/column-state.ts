import type { ColumnResizedEvent, GridApi } from 'ag-grid-community';

/**
 * 列宽 localStorage 持久化（能力对齐原 FillTable 列宽拖拽）。
 * 只持久化 { colId, width }：hide/pin/排序等运行时状态不入存，避免结构演进后旧数据污染。
 *
 * 恢复策略采用"渲染期合并"而非 gridReady 后 applyColumnState：
 * 业务列数组每次渲染重建时（React 新数组身份），applyColumnState 应用的宽度会被
 * 新 columnDefs 重置回列定义值；把持久化宽度直接合并进 colDefs 则对列定义变化天然免疫。
 */

const STORAGE_PREFIX = 'butler.data-table.';

interface PersistedColumnWidth {
  colId: string;
  width: number;
}

function storageKey(key: string): string {
  return STORAGE_PREFIX + key;
}

/** 读取持久化列宽；数据损坏 / 结构变更（列已不存在）时静默忽略。 */
export function loadPersistedColumnWidths(key: string): PersistedColumnWidth[] {
  try {
    const raw = localStorage.getItem(storageKey(key));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (it): it is PersistedColumnWidth =>
        typeof it === 'object' &&
        it != null &&
        typeof (it as PersistedColumnWidth).colId === 'string' &&
        typeof (it as PersistedColumnWidth).width === 'number' &&
        (it as PersistedColumnWidth).width > 0,
    );
  } catch {
    return [];
  }
}

/**
 * 绑定列宽变化监听：拖拽/自适应结束时同步回调 onWidthChange（内存即时生效），
 * 防抖 300ms 后全量落盘 localStorage（跨刷新/重进恢复）。
 * 返回解绑函数。
 */
export function bindColumnWidthPersistence(
  key: string,
  api: GridApi,
  onWidthChange: (colId: string, width: number) => void,
): () => void {
  let timer: number | undefined;
  const handler = (event: ColumnResizedEvent) => {
    if (!event.finished) return; // 拖拽过程中的中间帧不处理
    for (const col of event.columns ?? []) {
      onWidthChange(col.getId(), col.getActualWidth());
    }
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      const widths = api
        .getColumnState()
        .map(({ colId, width }) => ({ colId, width }))
        .filter((it): it is PersistedColumnWidth => typeof it.width === 'number');
      try {
        localStorage.setItem(storageKey(key), JSON.stringify(widths));
      } catch {
        // 存储不可用（隐私模式/超限）时静默降级为不持久化
      }
    }, 300);
  };
  api.addEventListener('columnResized', handler);
  return () => {
    window.clearTimeout(timer);
    api.removeEventListener('columnResized', handler);
  };
}
