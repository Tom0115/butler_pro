import type { ProRow } from './types';

// 单元格小工具（写入 + 对齐/宽度展示映射）

// 泛型 Row 的索引签名只读（TS2862），经具体类型 ProRow 写入——各处强转的统一收口。
// 原位写行对象（不换行对象身份）的唯一通道：净化、归一、快照回填全走它
export function writeCell<Row extends ProRow>(
  row: Row,
  key: string,
  value: unknown,
): void {
  (row as ProRow)[key] = value;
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
