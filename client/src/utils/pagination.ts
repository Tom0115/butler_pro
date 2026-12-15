import { PAGE_SIZE_DEFAULT, PAGE_SIZE_MAX } from '@butler/api-contracts';
import { watch, type Ref } from 'vue';

export const DEFAULT_PAGE_SIZE = PAGE_SIZE_DEFAULT;

export const PAGE_SIZE_OPTIONS: number[] = [...new Set([10, DEFAULT_PAGE_SIZE, 50, PAGE_SIZE_MAX])]
  .filter((n) => n <= PAGE_SIZE_MAX)
  .sort((a, b) => a - b);

export function pageCountOf(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(total / Math.max(1, pageSize)));
}

export function usePagination(page: Ref<number>, pageSize: Ref<number>, total: Ref<number>) {
  watch([total, pageSize], ([nextTotal, nextPageSize]) => {
    const maxPage = pageCountOf(nextTotal, nextPageSize);
    if (page.value > maxPage) page.value = maxPage;
  });
  function clampTo(nextTotal: number): void {
    const maxPage = pageCountOf(nextTotal, pageSize.value);
    if (page.value > maxPage) page.value = maxPage;
  }
  return { clampTo };
}
