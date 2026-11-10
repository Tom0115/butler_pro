import { ERR, type ImportIssue } from '@butler/api-contracts';
import type { z } from 'zod';
import { dec } from '../../../common/utils/money.js';
import { normalizeForDup } from '../item/product-shared.js';

// 商品导入 v2 纯规则：无 IO、可独立单测；validate 与 commit 共用同一套口径。

export const IMPORT_COLUMN_LABELS: Record<string, string> = {
  row: '行号',
  name: '商品名称',
  code: '编码',
  aliases: '别名',
  categoryPath: '分类',
  brandName: '品牌',
  spec: '规格',
  unitName: '单位名称',
  salePrice: '销售价',
  purchasePrice: '进货价',
  initialQty: '期初库存',
  minStock: '库存下限',
  maxStock: '库存上限',
  remark: '备注',
};

export function importColumnLabel(field: string | undefined): string {
  if (!field) return '_row';
  return IMPORT_COLUMN_LABELS[field] ?? field;
}

/** Excel 真实行号：前端回传 row 优先，缺省按「表头第 1 行」回落为下标 + 2。 */
export function excelRowOf(raw: unknown, index: number): number {
  if (raw != null && typeof raw === 'object' && 'row' in raw) {
    const r = (raw as { row?: unknown }).row;
    if (typeof r === 'number' && Number.isInteger(r) && r > 0) return r;
  }
  return index + 2;
}

/** zod 行内校验失败 → 行级 issue（一条失败一行，绝不整批 400）。 */
export function mapZodIssues(error: z.ZodError): ImportIssue[] {
  return error.issues.map((it) => ({
    severity: 'error' as const,
    column: importColumnLabel(it.path[0] as string | undefined),
    code: ERR.PRODUCT.IMPORT_FIELD_INVALID,
    message: it.message,
  }));
}

/** 别名串按半角逗号/中文逗号/顿号拆（导入口径比新增表单宽松）。 */
export function splitImportAliases(raw: string): string[] {
  return raw
    ? raw
        .split(/[,，、]/)
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
}

/** 分类路径按 / 逐级拆。 */
export function splitCategoryPath(raw: string): string[] {
  return raw
    ? raw
        .split('/')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
}

/** 文件内查重键：名称|规格|品牌名（不落库，仅同文件内比对）。 */
export function fileDupKeyOf(name: string, spec: string, brandName: string): string {
  return `${normalizeForDup(name)}\u0001${normalizeForDup(spec)}\u0001${normalizeForDup(brandName)}`;
}

/** 库存下限 > 上限（任一缺失不算越界）。 */
export function isMinGreaterThanMax(
  min: string | null | undefined,
  max: string | null | undefined,
): boolean {
  if (min == null || max == null) return false;
  return dec(min).gt(dec(max));
}
