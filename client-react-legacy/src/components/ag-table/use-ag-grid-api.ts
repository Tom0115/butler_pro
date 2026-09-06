import { useRef } from 'react';
import type { GridApi } from 'ag-grid-community';
import type { RefObject } from 'react';

/**
 * 类型安全的 GridApi 句柄：`const apiRef = useAgGridApi<ProductDto>()` 后传给
 * `<AgTable apiRef={apiRef} />`。grid 就绪前与销毁后为 null，调用前需判空。
 */
export function useAgGridApi<TData>(): RefObject<GridApi<TData> | null> {
  return useRef<GridApi<TData> | null>(null);
}
