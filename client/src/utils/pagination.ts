import { PAGE_SIZE_DEFAULT, PAGE_SIZE_MAX } from '@butler/api-contracts';

// 分页刻度（2026-10-23 收口）：上限与默认值的物理源在契约包的 PageQuerySchema
// （`pageSize` 的 `.max(PAGE_SIZE_MAX).default(PAGE_SIZE_DEFAULT)`），前端不另写字面量——
// 否则契约收紧后选择器会给出服务端必拒的档位（超上限即 400）。
export const DEFAULT_PAGE_SIZE = PAGE_SIZE_DEFAULT;

// 选择器档位：三个常用档 + 契约上限；过滤掉超上限的档（服务端必拒）、去重、升序。
// 类型用可变数组——naive 的 `page-sizes` 形参是 `(number|PaginationSizeOption)[]`（TS4104）。
export const PAGE_SIZE_OPTIONS: number[] = [
  ...new Set([10, DEFAULT_PAGE_SIZE, 50, PAGE_SIZE_MAX]),
]
  .filter((n) => n <= PAGE_SIZE_MAX)
  .sort((a, b) => a - b);
