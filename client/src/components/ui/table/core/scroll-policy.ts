import type { TableSorterState } from './types';

export interface ScrollAnchorInput {
  page: number;
  pageSize: number;
  sorter: TableSorterState | null;
}

export function scrollAnchorOf(input: ScrollAnchorInput): string {
  return `${input.page}|${input.pageSize}|${input.sorter?.key ?? ''}|${input.sorter?.order ?? ''}`;
}

export function shouldResetScroll(previous: string, next: string): boolean {
  return previous !== next;
}
