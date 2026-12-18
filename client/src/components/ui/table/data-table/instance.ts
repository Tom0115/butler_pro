import type { DisplayColumn } from '../core/column';

export interface DataTableInstance<Row extends object> {
  getVisibleColumns(): DisplayColumn<Row>[];
  getSelectedRows(): Row[];
  clearSorter(): void;
}
