import type { EntryRow } from './types';

// EntryTable 编辑域的行值写入工具（展示层工具 alignClass/cssWidth 在 table-kernel/cell.ts）

// 泛型 Row 的索引签名只读（TS2862），经具体类型 EntryRow 写入——各处强转的统一收口
export function writeCell<Row extends EntryRow>(
  row: Row,
  key: string,
  value: EntryRow[string],
): void {
  (row as EntryRow)[key] = value;
}
