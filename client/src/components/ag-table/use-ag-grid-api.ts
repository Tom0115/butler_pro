import { shallowRef } from 'vue';
import type { GridApi } from 'ag-grid-community';

/**
 * 类型安全的 GridApi 句柄：`const apiRef = useAgGridApi<ProductDto>()` 后传给
 * `<AgTable :api-ref="apiRef" />`。grid 就绪前与销毁后为 null，调用前需判空。
 */
export function useAgGridApi<TData>() {
  return shallowRef<GridApi<TData> | null>(null);
}
