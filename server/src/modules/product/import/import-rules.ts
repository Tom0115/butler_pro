import {
  CATEGORY_MAX_LEVEL,
  CATEGORY_NAME_MAX,
  ERR,
  IMPORT_ISSUE_SEVERITY,
  normalizeForDup,
  PRODUCT_FIELD_LABELS,
  type ImportIssueDto,
  type ImportIssueSeverity,
} from '@butler/api-contracts';
import type { z } from 'zod';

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
  return PRODUCT_FIELD_LABELS[field as keyof typeof PRODUCT_FIELD_LABELS] ?? field;
}

export function excelRowOf(raw: unknown, index: number): number {
  if (raw != null && typeof raw === 'object' && 'row' in raw) {
    const r = (raw as { row?: unknown }).row;
    if (typeof r === 'number' && Number.isInteger(r) && r > 0) return r;
  }
  return index + 2;
}

export function mapZodIssues(error: z.ZodError): ImportIssueDto[] {
  return error.issues.map((it) => ({
    severity: IMPORT_ISSUE_SEVERITY.ERROR,
    column: importColumnLabel(it.path[0] as string | undefined),
    code: ERR.PRODUCT.IMPORT_FIELD_INVALID,
    message: it.message,
  }));
}

export function splitImportAliases(raw: string): string[] {
  return raw
    ? raw
        .split(/[,，、]/)
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
}

export function splitCategoryPath(raw: string): string[] {
  return raw
    ? raw
        .split('/')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
}

export function fileDupKeyOf(name: string, spec: string, brandName: string): string {
  return `${normalizeForDup(name)}\u0001${normalizeForDup(spec)}\u0001${normalizeForDup(brandName)}`;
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
      code: ERR.DICTIONARY.CATEGORY_LEVEL_EXCEEDED,
      message: `分类路径最多 ${CATEGORY_MAX_LEVEL} 级`,
    };
  }
  for (let s = 0; s < segs.length; s += 1) {
    if (segs[s].length > CATEGORY_NAME_MAX) {
      return {
        code: ERR.DICTIONARY.CATEGORY_NAME_TOO_LONG,
        message: `第 ${s + 1} 级「${segs[s]}」名称过长（最多 ${CATEGORY_NAME_MAX} 个字符）`,
      };
    }
  }
  return null;
}
