import type { ColDef, GridApi, GridOptions } from 'ag-grid-community';
/** 业务列定义 = AG Grid ColDef 全量透传（cellRenderer / valueFormatter / pinned / tooltipField 等均可直接用）。 */
export type DataTableColumn<TData> = ColDef<TData>;

/**
 * 封装独占的 gridOptions 键：这些选项由 DataTable 统一管理，
 * 业务传入 gridOptions 时携带这些键会被忽略（合并时被封装层覆盖，见 DataTable.vue）。
 */
export const AG_TABLE_OWNED_KEYS = [
  'columnDefs',
  'rowData',
  'getRowId',
  'pagination',
  'paginationPageSize',
  'theme',
  'localeText',
  'loading',
  'onGridReady',
  'onGridPreDestroyed',
] as const;

/**
 * 业务可透传的原生配置 = GridOptions 去掉封装独占键。
 * 全部事件回调（onRowClicked / onSelectionChanged / onCellClicked …）与
 * 原生选项（rowSelection / quickFilterText / domLayout / onCellValueChanged …）由此透传。
 */
export type DataTableGridOptions<TData> = Omit<GridOptions<TData>, (typeof AG_TABLE_OWNED_KEYS)[number]>;

/** 受控分页（服务端分页标准形态）：由页面状态驱动 current/pageSize，total 来自接口。 */
export interface DataTablePaginationConfig {
  /** 数据总条数 */
  total: number;
  /** 页码或每页条数变化回调（usePagination 的 onChange 直接兼容） */
  onChange: (page: number, pageSize: number) => void;
  /** 当前页，默认 1 */
  current?: number;
  /** 每页条数，默认 10 */
  pageSize?: number;
  /** 每页条数可选项，默认 [10, 20, 50, 100] */
  pageSizeOptions?: number[];
  showSizeChanger?: boolean;
  showQuickJumper?: boolean;
  /** 默认 `共 X 条`（项目统一口径） */
  showTotal?: (total: number, range: [number, number]) => string;
  /** 只有一页时隐藏分页条 */
  hideOnSinglePage?: boolean;
}

/** 客户端本地分页：全量 rowData 由 DataTable 内部切片，无需分页参数（导入预览、小数据集报表用）。 */
export interface DataTableLocalPaginationConfig {
  mode: 'local';
  /** 每页条数，默认 10 */
  pageSize?: number;
  /** 只有一页时隐藏分页条，默认 true（导入预览等小数据集场景）；需要恒显分页条时显式传 false */
  hideOnSinglePage?: boolean;
  /** 默认 false（本地小数据集一般不需要改条数） */
  showSizeChanger?: boolean;
  /** 每页条数可选项，默认 [10, 20, 50, 100] */
  pageSizeOptions?: number[];
  showTotal?: (total: number, range: [number, number]) => string;
}

export type DataTablePagination = false | DataTablePaginationConfig | DataTableLocalPaginationConfig;

export interface DataTableProps<TData extends object> {
  /** 列定义（AG Grid ColDef 透传，支持 cellRenderer 等全部能力） */
  columns: DataTableColumn<TData>[];
  /** 行数据；undefined 视为空数组（配合 loading 显示加载态） */
  rowData?: TData[];
  /**
   * 行唯一标识：字段名或取值函数，映射为 AG Grid getRowId——
   * 数据增量刷新（vue-query refetch）时按行 id 做 DOM 复用，不整表重绘。默认 'id'。
   */
  rowKey?: keyof TData & string | ((row: TData) => string);

  /** 加载中（AG Grid 内建 loading 遮罩） */
  loading?: boolean;
  /** 空态文案（纯文本）；默认走中文文案"暂无数据" */
  emptyText?: string;

  /** 密度：行高/表头高（small 38 / middle 46 / default 54）；可用 gridOptions.rowHeight 覆盖 */
  size?: 'small' | 'middle' | 'default';

  /**
   * 分页：缺省/false = 不显示分页；受控配置 = 服务端分页（本系统列表页标准形态）；
   * { mode: 'local' } = 客户端切片。AG Grid 内建分页始终强制关闭。
   */
  pagination?: DataTablePagination;

  /**
   * 容器高度（数字或 CSS 长度）。在 `flex h-full flex-col` 页根等 flex 容器内无需传（自动占满剩余高度）；
   * 在 Drawer/Modal 等无定高容器内使用时必须传，否则表格高度塌陷为 0。
   */
  height?: number | string;

  /** 列宽持久化标识（localStorage 按此 key 隔离）：同表格跨刷新/重进保持列宽；已调宽的列以持久化值为准（覆盖代码内 width 初始值）。省略则不持久化 */
  persistenceKey?: string;

  /**
   * AG Grid 原生配置透传：全部事件回调与原生选项经此透传。
   * 封装独占键（columnDefs/rowData/pagination/theme 等）在此传入会被忽略。
   */
  gridOptions?: DataTableGridOptions<TData>;

  /**
   * GridApi 句柄（shallowRef）：grid 就绪后赋值、销毁前置回 null。
   * 推荐配合 useAgGridApi() 使用，用于调用原生 API（ensureIndexVisible / exportDataAsExcel / 快照行选中 …）。
   */
  apiRef?: ShallowRef<GridApi<TData> | null>;

  /** grid 就绪回调（内部已持有 api，再回调业务；与 gridOptions.onGridReady 不可同用——后者已由封装占用） */
  onGridReady?: (api: GridApi<TData>) => void;
}
