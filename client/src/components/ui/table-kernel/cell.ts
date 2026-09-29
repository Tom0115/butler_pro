// 表格内核共享的单元格小工具（与编辑性无关的展示层工具归内核；编辑态工具归 EntryTable）

// 对齐映射为 class（默认左对齐不加类），td/th 不写内联样式
const ALIGN_CLASS = { left: undefined, center: 'ta-center', right: 'ta-right' } as const;
export function alignClass(align?: 'left' | 'center' | 'right'): string | undefined {
  return ALIGN_CLASS[align ?? 'left'];
}

// 宽度解析：数字按 px、字符串原样（如 '15%'）；undefined = 未定宽（弹性列，均分剩余空间）
export function cssWidth(width?: number | string): string | undefined {
  return typeof width === 'number' ? `${width}px` : width || undefined;
}
