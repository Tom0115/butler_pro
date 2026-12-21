import type { DataTableVisibleColumn } from './types';

export interface DataTableInstance {
  getVisibleColumns(): DataTableVisibleColumn[];
  scrollToTop(): void;
  clearActiveCell(): void;
  resetWidths(): void;
}
