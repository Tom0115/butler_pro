export type SortOrder = 'asc' | 'desc'

export interface TableSorterState {
  key: string
  order: SortOrder | null
}

export interface TableCellError {
  row: number
  key: string
  message?: string
}

export interface TableSummarySegment {
  label: string
  value: string
}

export interface TablePinState {
  left: string[]
  right: string[]
}

export interface TablePanelLayout {
  left: string[]
  center: string[]
  right: string[]
}

export type PanelZone = 'left' | 'center' | 'right'

export type ColumnAlign = 'left' | 'center' | 'right'

export type ColumnFixed = 'left' | 'right'

export type SortFnName = 'basic' | 'alphanumeric' | 'text'

export type CellSortValue = string | number | null | undefined

export type SortComparator = (a: CellSortValue, b: CellSortValue) => number

export type RowKeySelector<Row> = string | ((row: Row, index: number) => string)
