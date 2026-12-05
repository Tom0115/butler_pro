import {
  ERR,
  IMPORT_ISSUE_SEVERITY,
  IMPORT_ROW_STATUS,
  PRODUCT_FIELD_LABELS,
  ProductImportRowDtoSchema,
  STOCK_RANGE_MESSAGE_TEXT,
  isStockRangeReversed,
  normalizeCodeInput,
  type ImportDuplicatePolicy,
  type ImportIssueDto,
  type ImportMissingDictionaryDto,
  type ImportRowPreviewDto,
  type ImportRowStatus,
  type ProductImportRowDto,
} from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { resolveProductCode, type ProductCodePlan } from '../item/product-code-plan.js';
import { dupKeyOf } from '../item/product-write.js';
import { addImportIssue, excelRowOf, importRowHasError, importRowHasWarning, mapZodIssues } from './import-rules.js';
import { applyExistingDuplicates, applyFileDuplicates } from './product-import-duplicates.js';
import { applyDictionaryValidation, loadImportDictionary } from './product-import-dictionaries.js';

type ImportAnalysisDb = Pick<
  Prisma.TransactionClient,
  'category' | 'unit' | 'brand' | '$queryRaw'
>;

export interface ImportAnalysisRow {
  row: number;
  data: ProductImportRowDto | null;
  issues: ImportIssueDto[];
  duplicate: boolean;
  duplicateKind?: 'name' | 'code';
  duplicateKey?: string;
  codePlan: ProductCodePlan | null;
  brandOk: boolean;
  brandId: bigint | null;
  categoryId: bigint | null;
  unitId: bigint | null;
  dupKey: string | null;
  preview?: ImportRowPreviewDto;
  status: ImportRowStatus;
}

export const manualCodeOf = (row: ImportAnalysisRow): string | null =>
  row.codePlan?.kind === 'manual' ? row.codePlan.code : null;

interface ImportAnalysisResult {
  rows: ImportAnalysisRow[];
  missing: ImportMissingDictionaryDto;
  summary: {
    total: number;
    valid: number;
    warning: number;
    error: number;
    missingBrands: number;
    missingUnits: number;
    missingCategories: number;
  };
}

export async function analyzeImportRows(
  db: ImportAnalysisDb,
  rawRows: readonly Record<string, unknown>[],
  policy: ImportDuplicatePolicy,
): Promise<ImportAnalysisResult> {
  const rows: ImportAnalysisRow[] = [];

  rawRows.forEach((raw, index) => {
    const row = excelRowOf(raw, index);
    const parsed = ProductImportRowDtoSchema.safeParse(raw);
    if (!parsed.success) {
      rows.push({
        row,
        data: null,
        issues: mapZodIssues(parsed.error),
        duplicate: false,
        codePlan: null,
        brandOk: true,
        brandId: null,
        categoryId: null,
        unitId: null,
        dupKey: null,
        status: IMPORT_ROW_STATUS.ERROR,
      });
      return;
    }
    const data = parsed.data;
    rows.push({
      row,
      data,
      issues: [],
      duplicate: false,
      codePlan: null,
      brandOk: true,
      brandId: null,
      categoryId: null,
      unitId: null,
      dupKey: null,
      preview: {
        name: data.name,
        code: normalizeCodeInput(data.code),
        categoryPath: data.categoryPath,
        brandName: data.brandName,
        unitName: data.unitName,
        salePrice: data.salePrice,
      },
      status: IMPORT_ROW_STATUS.VALID,
    });
  });

  const works = rows.filter(
    (row): row is ImportAnalysisRow & { data: ProductImportRowDto } => row.data != null,
  );
  const missing: ImportMissingDictionaryDto = { brands: [], units: [], categories: [] };
  const seen = {
    brands: new Set<string>(),
    units: new Set<string>(),
    categories: new Set<string>(),
  };
  const dictionaries = await loadImportDictionary(db);

  for (const work of works) {
    const data = work.data;
    if (isStockRangeReversed(data.minStock, data.maxStock)) {
      addImportIssue(
        work.issues,
        IMPORT_ISSUE_SEVERITY.ERROR,
        PRODUCT_FIELD_LABELS.minStock,
        ERR.PRODUCT.IMPORT_MIN_GT_MAX,
        STOCK_RANGE_MESSAGE_TEXT,
      );
    }

    applyDictionaryValidation(work, dictionaries, missing, seen);

    try {
      work.codePlan = resolveProductCode({ raw: data.code, action: 'import' });
    } catch (e) {
      work.codePlan = null;
      addImportIssue(
        work.issues,
        IMPORT_ISSUE_SEVERITY.ERROR,
        PRODUCT_FIELD_LABELS.code,
        ERR.PRODUCT.CODE_INVALID,
        e instanceof BizException ? e.bizMessage : '编码不合法',
      );
    }

    work.dupKey = work.brandOk
      ? dupKeyOf(data.name, data.spec.trim() || null, work.brandId)
      : null;
  }

  await applyExistingDuplicates(db, works, policy);
  applyFileDuplicates(works, policy);

  for (const row of rows) {
    const hasError = importRowHasError(row.issues);
    const hasWarning = importRowHasWarning(row.issues);
    row.status = hasError
      ? IMPORT_ROW_STATUS.ERROR
      : hasWarning
        ? IMPORT_ROW_STATUS.WARNING
        : IMPORT_ROW_STATUS.VALID;
  }

  const valid = rows.filter((row) => row.status === IMPORT_ROW_STATUS.VALID).length;
  const warning = rows.filter((row) => row.status === IMPORT_ROW_STATUS.WARNING).length;
  const error = rows.filter((row) => row.status === IMPORT_ROW_STATUS.ERROR).length;

  return {
    rows,
    missing,
    summary: {
      total: rows.length,
      valid,
      warning,
      error,
      missingBrands: missing.brands.length,
      missingUnits: missing.units.length,
      missingCategories: missing.categories.length,
    },
  };
}
