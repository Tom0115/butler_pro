import type { EntryRow } from './types';

// EntryTable 主组件 / 子组件 / composable 共享的单元格小工具：
// 行值写入、对齐 class、宽度解析——此前散在各文件重复实现，收口于此

// 泛型 Row 的索引签名只读（TS2862），经具体类型 EntryRow 写入——各处强转的统一收口
export function writeCell<Row extends EntryRow>(
  row: Row,
  key: string,
  value: EntryRow[string],
): void {
  (row as EntryRow)[key] = value;
}

// 对齐映射为 class（默认左对齐不加类），td/th 不写内联样式
const ALIGN_CLASS = { left: undefined, center: 'ta-center', right: 'ta-right' } as const;
export function alignClass(align?: 'left' | 'center' | 'right'): string | undefined {
  return ALIGN_CLASS[align ?? 'left'];
}

// 宽度解析：数字按 px、字符串原样（如 '15%'）；undefined = 未定宽（弹性列，均分剩余空间）
export function cssWidth(width?: number | string): string | undefined {
  return typeof width === 'number' ? `${width}px` : width || undefined;
}
