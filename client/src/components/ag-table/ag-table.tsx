import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pagination } from 'antd';
import { AgGridReact } from 'ag-grid-react';
import type {
  ColDef,
  GridApi,
  GridOptions,
  GridPreDestroyedEvent,
  GridReadyEvent,
  GetRowIdParams,
} from 'ag-grid-community';
import type { CSSProperties, ReactNode } from 'react';
import { ensureAgGridSetup } from './setup';
import { useAgTableTheme } from './theme';
import { agTableLocaleZh } from './locale-zh';
import { bindColumnWidthPersistence, loadPersistedColumnWidths } from './column-state';
import type {
  AgTableLocalPaginationConfig,
  AgTablePaginationConfig,
  AgTableProps,
} from './types';
import './ag-table.css';

// Enterprise 模块 + 企业码在首个 AgTable 加载时注册一次（幂等）
ensureAgGridSetup();

/** 与 antd Table 一致的"共 X 条"总条数口径 */
const DEFAULT_SHOW_TOTAL = (total: number) => `共 ${total} 条`;

/** 列默认配置：排序/筛选默认关闭——服务端分页下客户端排序只作用于当前页易误导，由业务列显式开启。
 *  用 satisfies 保留字面量窄类型：展开进 ColDef<TData> 时不会引入泛型不兼容的字段类型。 */
const AG_TABLE_DEFAULT_COL_DEF = {
  resizable: true,
  sortable: false,
  filter: false,
  minWidth: 80,
} satisfies ColDef;

const EMPTY_ROW_DATA: unknown[] = [];

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch] ?? ch);
}

/**
 * AG Grid Enterprise 统一封装。业务页面只允许使用本组件，禁止直接 import ag-grid-*：
 * - 分页强制走 antd Pagination（AG Grid 内建分页始终关闭）
 * - 主题/文案/列默认配置统一在封装层（antd token 驱动）
 * - 原生能力经 gridOptions 透传、GridApi 经 apiRef / onGridReady 暴露
 */
export function AgTable<TData extends object>({
  columns,
  rowData,
  rowKey = 'id' as keyof TData & string,
  loading,
  emptyText,
  size = 'default',
  pagination,
  height,
  persistenceKey,
  gridOptions,
  apiRef,
  onGridReady,
  className,
  style,
}: AgTableProps<TData>) {
  const theme = useAgTableTheme();
  const innerApiRef = useRef<GridApi<TData> | null>(null);
  const unbindPersistenceRef = useRef<(() => void) | undefined>(undefined);

  // 列宽持久化：首渲染从 localStorage 灌入内存基准，此后拖拽即时更新内存、防抖落盘
  const widthsRef = useRef<Map<string, number> | undefined>(undefined);
  if (persistenceKey && widthsRef.current === undefined) {
    const saved = loadPersistedColumnWidths(persistenceKey);
    widthsRef.current = saved.length ? new Map(saved.map((s) => [s.colId, s.width])) : new Map();
  }

  // 渲染期把持久化宽度合并进列定义（colId 优先取显式 colId，其次 field）——
  // 业务列数组每次渲染重建时，已调宽的列不会被重置回代码里的初始宽度
  const mergedColumns = useMemo(() => {
    const widths = persistenceKey ? widthsRef.current : undefined;
    if (!widths?.size) return columns;
    return columns.map((col) => {
      const colId = col.colId ?? col.field;
      if (colId == null) return col;
      const persisted = widths.get(colId);
      return persisted != null && persisted !== col.width ? { ...col, width: persisted } : col;
    });
  }, [columns, persistenceKey]);

  // ---- 分页模式判定：'mode' in pagination 为本地切片，否则为受控（服务端）分页 ----
  const localCfg: AgTableLocalPaginationConfig | null =
    pagination && typeof pagination === 'object' && 'mode' in pagination ? pagination : null;
  const ctrlCfg = pagination && !localCfg ? (pagination as AgTablePaginationConfig) : null;

  const [localPage, setLocalPage] = useState({ page: 1, pageSize: 10 });
  const localPageSize = localCfg ? (localCfg.pageSize ?? 10) : 0;

  // pagination.pageSize 配置变化时重置回第 1 页并同步
  useEffect(() => {
    if (!localCfg) return;
    setLocalPage((prev) =>
      prev.pageSize === localPageSize ? prev : { page: 1, pageSize: localPageSize },
    );
  }, [localCfg, localPageSize]);

  // 本地分页：数据变少后页码越界时收敛到最后一页
  useEffect(() => {
    if (!localCfg) return;
    const total = rowData?.length ?? 0;
    const maxPage = Math.max(1, Math.ceil(total / localPage.pageSize));
    if (localPage.page > maxPage) {
      setLocalPage((prev) => ({ ...prev, page: maxPage }));
    }
  }, [localCfg, rowData, localPage.page, localPage.pageSize]);

  const handleLocalChange = useCallback((page: number, pageSize: number) => {
    setLocalPage((prev) => (prev.pageSize === pageSize ? { ...prev, page } : { page: 1, pageSize }));
  }, []);

  // 本地模式在此切片，服务端模式直接透传当前页数据
  const displayRowData = useMemo<TData[]>(() => {
    if (!localCfg) return rowData ?? (EMPTY_ROW_DATA as TData[]);
    const start = (localPage.page - 1) * localPage.pageSize;
    return (rowData ?? []).slice(start, start + localPage.pageSize);
  }, [localCfg, rowData, localPage.page, localPage.pageSize]);

  const getRowId = useCallback(
    (params: GetRowIdParams<TData>) =>
      typeof rowKey === 'function' ? rowKey(params.data) : String(params.data[rowKey]),
    [rowKey],
  );

  const handleGridReady = useCallback(
    (event: GridReadyEvent<TData>) => {
      const api = event.api;
      innerApiRef.current = api;
      if (apiRef) apiRef.current = api;
      if (persistenceKey) {
        unbindPersistenceRef.current = bindColumnWidthPersistence(
          persistenceKey,
          api,
          (colId, width) => widthsRef.current?.set(colId, width),
        );
      }
      onGridReady?.(api);
    },
    [apiRef, persistenceKey, onGridReady],
  );

  const handleGridPreDestroyed = useCallback(
    (_event: GridPreDestroyedEvent<TData>) => {
      unbindPersistenceRef.current?.();
      unbindPersistenceRef.current = undefined;
      innerApiRef.current = null;
      if (apiRef) apiRef.current = null;
    },
    [apiRef],
  );

  const userOptions = gridOptions ?? {};
  // 密度三档（对齐 antd Table small/middle/default 行高）；gridOptions.rowHeight 可覆盖
  const density =
    size === 'small'
      ? { rowHeight: 38, headerHeight: 38 }
      : size === 'middle'
        ? { rowHeight: 46, headerHeight: 46 }
        : {};
  const mergedOptions: GridOptions<TData> = {
    // 统一默认配置（业务可经 gridOptions 覆盖）
    suppressCellFocus: true,
    animateRows: false,
    enableBrowserTooltips: true, // tooltipField/tooltipValueGetter 走浏览器原生 title
    ...density,
    ...userOptions,
    defaultColDef: { ...AG_TABLE_DEFAULT_COL_DEF, ...userOptions.defaultColDef },
    // —— 以下为封装独占段，业务传入同键无效 ——
    theme,
    localeText: agTableLocaleZh,
    pagination: false, // 铁律：AG Grid 内建分页一律关闭，分页 UI 由封装层用 antd Pagination 实现
    loading,
    columnDefs: mergedColumns,
    rowData: displayRowData,
    getRowId,
    onGridReady: handleGridReady,
    onGridPreDestroyed: handleGridPreDestroyed,
    ...(emptyText
      ? { overlayNoRowsTemplate: `<div class="ag-table-empty">${escapeHtml(emptyText)}</div>` }
      : null),
  };

  const isAutoHeight = userOptions.domLayout === 'autoHeight';
  const containerStyle: CSSProperties | undefined =
    height != null || style ? { ...(height != null ? { height } : null), ...style } : undefined;

  let paginationNode: ReactNode | null = null;
  if (localCfg) {
    const total = rowData?.length ?? 0;
    if (total > localPage.pageSize) {
      paginationNode = (
        <Pagination
          className="ag-table-pagination"
          total={total}
          current={localPage.page}
          pageSize={localPage.pageSize}
          showSizeChanger={localCfg.showSizeChanger ?? false}
          pageSizeOptions={localCfg.pageSizeOptions}
          showTotal={localCfg.showTotal ?? DEFAULT_SHOW_TOTAL}
          onChange={handleLocalChange}
        />
      );
    }
  } else if (ctrlCfg && ctrlCfg.total !== 0) {
    // total 为 0 时隐藏，与 antd Table 行为一致
    paginationNode = (
      <Pagination
        className="ag-table-pagination"
        total={ctrlCfg.total}
        current={ctrlCfg.current}
        pageSize={ctrlCfg.pageSize}
        pageSizeOptions={ctrlCfg.pageSizeOptions}
        showSizeChanger={ctrlCfg.showSizeChanger}
        showQuickJumper={ctrlCfg.showQuickJumper}
        showTotal={ctrlCfg.showTotal ?? DEFAULT_SHOW_TOTAL}
        hideOnSinglePage={ctrlCfg.hideOnSinglePage}
        onChange={ctrlCfg.onChange}
      />
    );
  }

  return (
    <div
      className={['ag-table', isAutoHeight ? 'ag-table--auto' : '', className ?? '']
        .filter(Boolean)
        .join(' ')}
      style={containerStyle}
    >
      <div className="ag-table-grid">
        <AgGridReact<TData> {...mergedOptions} />
      </div>
      {paginationNode}
    </div>
  );
}
