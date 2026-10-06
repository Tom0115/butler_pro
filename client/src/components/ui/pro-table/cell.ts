import type { ProColumn, ProRow } from './types';

// 单元格小工具（写入 + 对齐/宽度展示映射 + 基线视同空判定）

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

// ---- 基线视同空（2026-10-05「基线不算数据」原则的判定单源）----

// 基线相等判定：数值比较（2026-10-05 用户质询定稿——此前是字符串形态枚举白名单
// {'0','0.00'}，本质在枚举文本形态，枚举不全就漏判：'0.00' !== '0' 同一陷阱两度咬人
// 即此因；数值域一律比数值，'0'/'0.00'/'0.0' 任何文本形态全部命中）。空串显式不等
// ——Number('') 是 0，不防会把空值误判成基线 0；非数值基线兜底字符串全等（当前无
// 此形态，防御性收口）
export function isBaselineValue(col: ProColumn, v: string): boolean {
  if (col.emptyDefault == null) return false;
  const t = v.trim();
  if (t === '') return false;
  const base = Number(col.emptyDefault);
  return Number.isNaN(base) ? t === String(col.emptyDefault).trim() : Number(t) === base;
}

// 基线视同空：列声明 baselineBlankWhen 且谓词对该行为真时，值=基线 → 该格按空呈现。
// 消费方：浏览文本 cellText、零值/下限警示、编辑初值代理（ProTable 三面）与
// use-suggest 的有值判定、Ctrl+D 空行判定共用本源
export function isBaselineBlank(col: ProColumn, row: ProRow): boolean {
  if (!col.baselineBlankWhen?.(row)) return false;
  return isBaselineValue(col, String(row[col.key] ?? ''));
}
