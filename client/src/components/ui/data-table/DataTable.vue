<script setup lang="ts" generic="TData extends object">
import { AgGridVue } from 'ag-grid-vue3';
import { NPagination } from 'naive-ui';
import type {
  ColDef,
  GetRowIdParams,
  GridPreDestroyedEvent,
  GridReadyEvent,
} from 'ag-grid-community';
import { ensureAgGridSetup } from './setup';
import { useDataTableTheme } from './theme';
import { dataTableLocaleZh } from './locale-zh';
import { bindColumnWidthPersistence, loadPersistedColumnWidths } from './column-state';
import type {
  DataTableLocalPaginationConfig,
  DataTablePaginationConfig,
  DataTableProps,
} from './types';
import './data-table.css';
defineOptions({ name: 'DataTable' });

ensureAgGridSetup(); // Enterprise 模块 + 企业码注册（幂等）

const props = defineProps<DataTableProps<TData>>();

const theme = useDataTableTheme();

const DEFAULT_SHOW_TOTAL = (total: number) => `共 ${total} 条`;

/** 每页条数可选项默认值：业务侧开 showSizeChanger 即可，无需逐页传 options */
const DEFAULT_PAGE_SIZE_OPTIONS = [10, 20, 50, 100];

function showTotalText(
  cfgTotal: ((total: number, range: [number, number]) => string) | undefined,
  total: number,
  page: number,
  pageSize: number,
): string {
  const start = Math.min((page - 1) * pageSize + 1, total);
  const end = Math.min(page * pageSize, total);
  return cfgTotal ? cfgTotal(total, [start, end]) : DEFAULT_SHOW_TOTAL(total);
}

/** 列默认配置：排序/筛选默认关闭——服务端分页下客户端排序只作用于当前页易误导，由业务列显式开启。
 *  表头 ⋮ 菜单按钮全局隐藏（2026-09-28）：默认列（不可排序/无筛选）下菜单只剩通用页签，无实际用途；
 *  哪列要菜单，在该列 colDef 里显式 suppressHeaderMenuButton: false 覆盖回来即可。 */
const AG_TABLE_DEFAULT_COL_DEF = {
  resizable: true,
  sortable: false,
  filter: false,
  suppressHeaderMenuButton: true,
  minWidth: 80,
} satisfies ColDef;

// 列宽持久化：挂载时从 localStorage 灌入内存基准，此后拖拽即时更新内存、防抖落盘。
// shallowRef：Map 内容变化不触发本组件重算——
// 合并只发生在列定义重建时，拖拽中的实时宽度由 AG Grid 自身管理
const widths = shallowRef(
  new Map<string, number>(
    props.persistenceKey
      ? loadPersistedColumnWidths(props.persistenceKey).map((s) => [s.colId, s.width])
      : [],
  ),
);

// 渲染期把持久化宽度合并进列定义（colId 优先取显式 colId，其次 field）——
// 业务列数组每次重建时，已调宽的列不会被重置回代码里的初始宽度（pitfalls ⑯）
const mergedColumns = computed(() => {
  const w = props.persistenceKey ? widths.value : undefined;
  if (!w?.size) return props.columns;
  return props.columns.map((col) => {
    const colId = col.colId ?? col.field;
    if (colId == null) return col;
    const persisted = w.get(colId);
    return persisted != null && persisted !== col.width ? { ...col, width: persisted } : col;
  });
});

// ---- 分页模式判定：'mode' in pagination 为本地切片，否则为受控（服务端）分页 ----
const localCfg = computed<DataTableLocalPaginationConfig | null>(() =>
  props.pagination && typeof props.pagination === 'object' && 'mode' in props.pagination
    ? props.pagination
    : null,
);
const ctrlCfg = computed<DataTablePaginationConfig | null>(() =>
  props.pagination && !localCfg.value ? (props.pagination as DataTablePaginationConfig) : null,
);

const localPage = ref({ page: 1, pageSize: 10 });
const localPageSize = computed(() => localCfg.value?.pageSize ?? 10);

// pagination.pageSize 配置变化时重置回第 1 页并同步；immediate 兜初始同步——
// computed 基线建立时已等于配置值、之后不再变化，非 immediate 的 watch 回调一次都不会触发
watch(
  localPageSize,
  (ps) => {
    if (localPage.value.pageSize !== ps) {
      localPage.value = { page: 1, pageSize: ps };
    }
  },
  { immediate: true },
);

// 本地分页：数据变少后页码越界时收敛到最后一页
watch(
  [() => props.rowData, () => localPage.value.page, () => localPage.value.pageSize],
  () => {
    if (!localCfg.value) return;
    const total = props.rowData?.length ?? 0;
    const maxPage = Math.max(1, Math.ceil(total / localPage.value.pageSize));
    if (localPage.value.page > maxPage) {
      localPage.value = { ...localPage.value, page: maxPage };
    }
  },
);

function handleLocalChange(page: number, pageSize: number) {
  localPage.value =
    localPage.value.pageSize === pageSize
      ? { ...localPage.value, page }
      : { page: 1, pageSize };
}

// 本地模式在此切片，服务端模式直接透传当前页数据
const displayRowData = computed<TData[]>(() => {
  if (!localCfg.value) return props.rowData ?? [];
  const start = (localPage.value.page - 1) * localPage.value.pageSize;
  return (props.rowData ?? []).slice(start, start + localPage.value.pageSize);
});

const getRowId = (params: GetRowIdParams<TData>) =>
  typeof props.rowKey === 'function'
    ? props.rowKey(params.data)
    : String(params.data[(props.rowKey ?? 'id') as keyof TData & string]);

// ---- GridApi 句柄 + 列宽持久化绑定 ----
let unbindPersistence: (() => void) | undefined;

function handleGridReady(event: GridReadyEvent<TData>) {
  const api = event.api;
  // apiRef 是句柄式 prop：grid 就绪赋值、销毁置空
  // eslint-disable-next-line vue/no-mutating-props
  if (props.apiRef) props.apiRef.value = api;
  if (props.persistenceKey) {
    unbindPersistence = bindColumnWidthPersistence(
      props.persistenceKey,
      api,
      (colId, width) => {
        widths.value.set(colId, width);
      },
    );
  }
  props.onGridReady?.(api);
}

function handleGridPreDestroyed(_event: GridPreDestroyedEvent<TData>) {
  unbindPersistence?.();
  unbindPersistence = undefined;
  // eslint-disable-next-line vue/no-mutating-props
  if (props.apiRef) props.apiRef.value = null;
}

// ---- grid 配置：封装默认值（可被 gridOptions 覆盖）→ 业务透传；独占键在模板内后置覆盖 ----
const passthroughOptions = computed(() => {
  const { defaultColDef: userDefaultColDef, ...rest } = props.gridOptions ?? {};
  return {
    suppressCellFocus: true,
    animateRows: false,
    enableBrowserTooltips: true, // tooltipField/tooltipValueGetter 走浏览器原生 title
    ...(props.size === 'small'
      ? { rowHeight: 38, headerHeight: 38 }
      : props.size === 'middle'
        ? { rowHeight: 46, headerHeight: 46 }
        : {}),
    ...rest,
    defaultColDef: {
      ...AG_TABLE_DEFAULT_COL_DEF,
      ...userDefaultColDef,
    },
  };
});
const overlayNoRows = computed(() =>
  props.emptyText
    ? `<div class="py-[24px] text-sm text-black/25">${escapeHtml(props.emptyText)}</div>`
    : undefined,
);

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

const isAutoHeight = computed(() => props.gridOptions?.domLayout === 'autoHeight');
const containerStyle = computed(() =>
  props.height != null ? { height: props.height } : undefined,
);

// ---- 分页视图（naive n-pagination 受控形态） ----
interface PaginationView {
  total: number;
  page: number;
  pageSize: number;
  showSizePicker: boolean;
  pageSizes: number[];
  showQuickJumper: boolean | undefined;
  prefix: string;
}

const paginationView = computed<PaginationView | null>(() => {
  if (localCfg.value) {
    const total = props.rowData?.length ?? 0;
    if ((localCfg.value.hideOnSinglePage ?? true) && total <= localPage.value.pageSize) {
      return null;
    }
    const { page, pageSize } = localPage.value;
    return {
      total,
      page,
      pageSize,
      showSizePicker: localCfg.value.showSizeChanger ?? false,
      pageSizes: localCfg.value.pageSizeOptions ?? DEFAULT_PAGE_SIZE_OPTIONS,
      showQuickJumper: undefined,
      prefix: showTotalText(localCfg.value.showTotal, total, page, pageSize),
    };
  }
  const ctrl = ctrlCfg.value;
  if (!ctrl || ctrl.total === 0) return null;
  const page = ctrl.current ?? 1;
  const pageSize = ctrl.pageSize ?? 10;
  if (ctrl.hideOnSinglePage && ctrl.total <= pageSize) return null;
  return {
    total: ctrl.total,
    page,
    pageSize,
    showSizePicker: ctrl.showSizeChanger ?? false,
    pageSizes: ctrl.pageSizeOptions ?? DEFAULT_PAGE_SIZE_OPTIONS,
    showQuickJumper: ctrl.showQuickJumper,
    prefix: showTotalText(ctrl.showTotal, ctrl.total, page, pageSize),
  };
});

function handlePageChange(p: number) {
  if (localCfg.value) {
    handleLocalChange(p, localPage.value.pageSize);
  } else if (ctrlCfg.value) {
    ctrlCfg.value.onChange(p, ctrlCfg.value.pageSize ?? 10);
  }
}

function handlePageSizeChange(ps: number) {
  if (localCfg.value) {
    handleLocalChange(1, ps);
  } else if (ctrlCfg.value) {
    ctrlCfg.value.onChange(ctrlCfg.value.current ?? 1, ps);
  }
}
</script>

<template>
  <div
    data-table
    :class="
      isAutoHeight
        ? 'flex min-h-0 flex-none flex-col overflow-hidden'
        : 'flex min-h-0 flex-1 flex-col overflow-hidden'
    "
    :style="containerStyle"
  >
    <div :class="isAutoHeight ? 'min-h-0 flex-none' : 'min-h-0 flex-1'">
      <!-- 主题 CSS 的 .ag-root-wrapper 高度 = 挂载 div 的 100%，ag-grid-vue3 不给挂载 div
           任何默认宽高，缺了整条高度链塌陷为 0（表格不可见，pitfalls ㉓） -->
      <ag-grid-vue
        style="width: 100%; height: 100%"
        v-bind="passthroughOptions"
        :theme="theme"
        :locale-text="dataTableLocaleZh"
        :pagination="false"
        :loading="props.loading ?? false"
        :column-defs="mergedColumns"
        :row-data="displayRowData"
        :get-row-id="getRowId"
        :overlay-no-rows-template="overlayNoRows"
        @grid-ready="handleGridReady"
        @grid-pre-destroyed="handleGridPreDestroyed"
      />
    </div>
    <!-- 表尾插槽：合计行 / 视图切换等（位于表格与分页之间） -->
    <div
      v-if="$slots.footer"
      class="flex-none border-t border-[#f0f0f0]"
    >
      <slot name="footer" />
    </div>
    <n-pagination
      v-if="paginationView"
      class="my-[8px] flex justify-end"
      :item-count="paginationView.total"
      :page="paginationView.page"
      :page-size="paginationView.pageSize"
      :show-size-picker="paginationView.showSizePicker"
      :page-sizes="paginationView.pageSizes"
      :show-quick-jumper="paginationView.showQuickJumper"
      @update:page="handlePageChange"
      @update:page-size="handlePageSizeChange"
    >
      <template #prefix>
        {{ paginationView.prefix }}
      </template>
    </n-pagination>
  </div>
</template>
