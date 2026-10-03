import {
  columnOrderingFeature,
  columnPinningFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  createPaginatedRowModel,
  createSortedRowModel,
  rowPaginationFeature,
  rowSelectionFeature,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_basic,
  sortFn_text,
  tableFeatures,
} from '@tanstack/vue-table';
import type { ProColumn } from './types';

// 列 meta 契约：ColumnDef 携带整份业务列定义（皮肤渲染、编辑域谓词、面板全靠它取回）
export interface ProColumnMeta {
  biz: ProColumn;
}

// ProTable 特性注册表（模块级单例，静态拼装）：形态差异全部经 options 表达而非裁剪特性——
// entry 用 enableSorting: false / manualPagination: true 关闭（特性注册但休眠），
// remote 排序/分页用 manualSorting / manualPagination（只外抛状态不做本地处理）。
// 特性行模型必须与特性一同注册（v9 校验：sortedRowModel 配 rowSortingFeature，
// paginatedRowModel 配 rowPaginationFeature）
export const PRO_FEATURES = tableFeatures({
  columnSizingFeature,
  columnVisibilityFeature,
  columnOrderingFeature,
  columnPinningFeature,
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  rowSelectionFeature,
  rowPaginationFeature,
  paginatedRowModel: createPaginatedRowModel(),
  // 排序函数注册表：ProColumn.sortFn 的字符串名合法名单（'basic' 覆盖数值与字符串）
  sortFns: { basic: sortFn_basic, alphanumeric: sortFn_alphanumeric, text: sortFn_text },
  columnMeta: {} as ProColumnMeta,
});

export type ProFeatures = typeof PRO_FEATURES;
