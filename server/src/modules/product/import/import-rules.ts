import { ERR, CATEGORY_MAX_LEVEL, CATEGORY_NAME_MAX, IMPORT_ISSUE_SEVERITY, type ImportIssueDto, type ImportIssueSeverity } from '@butler/api-contracts';
import type { z } from 'zod';
import { dec } from '@butler/money-kernel';
import { normalizeForDup } from '../../../common/utils/name-dup.js';

// 商品导入 v2 纯规则：无 IO、可独立单测；validate 与 commit 共用同一套口径。

const IMPORT_COLUMN_LABELS: Record<string, string> = {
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

export function importRowHasError(issues: readonly ImportIssueDto[]): boolean {
  return issues.some((issue) => issue.severity === IMPORT_ISSUE_SEVERITY.ERROR);
}

export function importRowHasWarning(issues: readonly ImportIssueDto[]): boolean {
  return issues.some((issue) => issue.severity === IMPORT_ISSUE_SEVERITY.WARNING);
}

export function addImportIssue(
  issues: ImportIssueDto[],
  severity: ImportIssueSeverity,
  column: string,
  code: string,
  message: string,
): void {
  issues.push({ severity, column, code, message });
}

function importColumnLabel(field: string | undefined): string {
  if (!field) return '_row';
  return IMPORT_COLUMN_LABELS[field] ?? field;
}

// Excel 真实行号：前端回传 row 优先，缺省按「表头第 1 行」回落为下标 + 2。
export function excelRowOf(raw: unknown, index: number): number {
  if (raw != null && typeof raw === 'object' && 'row' in raw) {
    const r = (raw as { row?: unknown }).row;
    if (typeof r === 'number' && Number.isInteger(r) && r > 0) return r;
  }
  return index + 2;
}

// zod 行内校验失败 → 行级 issue（一条失败一行，绝不整批 400）。
export function mapZodIssues(error: z.ZodError): ImportIssueDto[] {
  return error.issues.map((it) => ({
    severity: IMPORT_ISSUE_SEVERITY.ERROR,
    column: importColumnLabel(it.path[0] as string | undefined),
    code: ERR.PRODUCT.IMPORT_FIELD_INVALID,
    message: it.message,
  }));
}

// 别名串按半角逗号/中文逗号/顿号拆（导入口径比新增表单宽松）。
export function splitImportAliases(raw: string): string[] {
  return raw
    ? raw
        .split(/[,，、]/)
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
}

// 分类路径按 / 逐级拆。
export function splitCategoryPath(raw: string): string[] {
  return raw
    ? raw
        .split('/')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
}

// 文件内查重键：名称|规格|品牌名（不落库，仅同文件内比对）。
export function fileDupKeyOf(name: string, spec: string, brandName: string): string {
  return `${normalizeForDup(name)}\u0001${normalizeForDup(spec)}\u0001${normalizeForDup(brandName)}`;
}

// 库存下限 > 上限（任一缺失不算越界）。
export function isMinGreaterThanMax(
  min: string | null | undefined,
  max: string | null | undefined,
): boolean {
  if (min == null || max == null) return false;
  return dec(min).gt(dec(max));
}

interface FileDuplicateEntry {
  row: number;
  nameKey: string;
  codeKey: string | null;
  eligible: boolean;
}

interface FileDuplicateResult {
  nameGroups: number[][];
  codeRows: Map<number, number>;
}

export function detectFileDuplicates(
  entries: ReadonlyArray<FileDuplicateEntry>,
): FileDuplicateResult {
  const nameMap = new Map<string, number[]>();
  const codeSeen = new Map<string, number>();
  const codeRows = new Map<number, number>();
  entries.forEach((entry, index) => {
    if (!entry.eligible) return;
    if (entry.nameKey) {
      const group = nameMap.get(entry.nameKey);
      if (group) group.push(index);
      else nameMap.set(entry.nameKey, [index]);
    }
    if (entry.codeKey) {
      const prevRow = codeSeen.get(entry.codeKey);
      if (prevRow != null) codeRows.set(index, prevRow);
      else codeSeen.set(entry.codeKey, entry.row);
    }
  });
  const nameGroups = Array.from(nameMap.values())
    .filter((group) => group.length > 1)
    .map((group) => group.sort((a, b) => entries[a].row - entries[b].row));
  return { nameGroups, codeRows };
}

export function categoryPathShapeIssue(
  segs: readonly string[],
): { code: string; message: string } | null {
  if (segs.length > CATEGORY_MAX_LEVEL) {
    return {
      code: ERR.PRODUCT.CATEGORY_LEVEL_EXCEEDED,
      message: `分类路径最多 ${CATEGORY_MAX_LEVEL} 级`,
    };
  }
  for (let s = 0; s < segs.length; s += 1) {
    if (segs[s].length > CATEGORY_NAME_MAX) {
      return {
        code: ERR.PRODUCT.CATEGORY_NAME_TOO_LONG,
        message: `第 ${s + 1} 级「${segs[s]}」名称过长（最多 ${CATEGORY_NAME_MAX} 个字符）`,
      };
    }
  }
  return null;
}
