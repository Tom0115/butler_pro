import { MAX_MONEY_2 } from '@butler/money-core';
import { normalizeMoneyBlurValue } from '@/utils/money-input';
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

// 列基线（emptyDefault）的全部存储形态：声明原值 + blur 归一形态。blur 落基线走金额
// 归一管线（'0' 落库为 '0.00'），任何"值 = 基线？"的比较两种形态都必须认——裸比声明
// 原值会被归一形态骗过（单价格链路两度实证：suggest 触发判定、显示门控先后踩坑）
export function colBaselineForms(col: ProColumn): Set<string> | null {
  if (col.emptyDefault == null) return null;
  const raw = String(col.emptyDefault).trim();
  const norm = normalizeMoneyBlurValue(raw, {
    precision: 2,
    min: col.min != null ? String(col.min) : `-${MAX_MONEY_2}`,
    max: col.max != null ? String(col.max) : MAX_MONEY_2,
    minimalDecimal: col.minimalDecimal === true,
  });
  const forms = new Set([raw]);
  if (norm != null && norm !== raw) forms.add(norm);
  return forms;
}

// 基线视同空：列声明 baselineBlankWhen 且谓词对该行为真时，值=基线 → 该格按空呈现。
// 三处消费（浏览文本 cellText、零值/下限警示、编辑初值代理）与 use-suggest 的有值
// 判定共用本源
export function isBaselineBlank(col: ProColumn, row: ProRow): boolean {
  if (!col.baselineBlankWhen?.(row)) return false;
  const forms = colBaselineForms(col);
  if (!forms) return false;
  const v = String(row[col.key] ?? '').trim();
  return v !== '' && forms.has(v);
}
