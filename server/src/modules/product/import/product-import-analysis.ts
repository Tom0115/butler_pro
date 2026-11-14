import {
  BRAND_STATUS,
  ERR,
  ProductImportRowSchema,
  UNIT_STATUS,
  normalizeCodeInput,
  type ImportIssue,
  type ImportMissingCategory,
  type ImportMissingMasterData,
  type ImportRowPreview,
  type ImportRowStatus,
  type ProductImportRowDto,
} from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { normalizeForDup } from '../../../common/utils/name-dup.js';
import { assertCodeShape } from '../item/product-code.js';
import { dupKeyOf } from '../item/product-shared.js';
import { disabledMessage } from '../master-data/master-data-shared.js';
import {
  categoryPathShapeIssue,
  detectFileDuplicates,
  excelRowOf,
  fileDupKeyOf,
  isMinGreaterThanMax,
  mapZodIssues,
  splitCategoryPath,
} from './import-rules.js';

type ImportAnalysisDb = Pick<
  Prisma.TransactionClient,
  'category' | 'unit' | 'brand' | '$queryRaw'
>;

export interface ImportAnalysisRow {
  row: number;
  data: ProductImportRowDto | null;
  issues: ImportIssue[];
  duplicate: boolean;
  duplicateKind?: 'name' | 'code';
  duplicateKey?: string;
  codeNorm: string;
  codeInvalid: boolean;
  brandOk: boolean;
  brandId: bigint | null;
  categoryId: bigint | null;
  unitId: bigint | null;
  dupKey: string | null;
  preview?: ImportRowPreview;
  status: ImportRowStatus;
}

interface ImportAnalysisResult {
  rows: ImportAnalysisRow[];
  missing: ImportMissingMasterData;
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

export function importRowHasError(issues: readonly ImportIssue[]): boolean {
  return issues.some((issue) => issue.severity === 'error');
}

function importRowHasWarning(issues: readonly ImportIssue[]): boolean {
  return issues.some((issue) => issue.severity === 'warning');
}

function addIssue(
  issues: ImportIssue[],
  severity: 'error' | 'warning',
  column: string,
  code: string,
  message: string,
): void {
  issues.push({ severity, column, code, message });
}

function pushUniqueStrings(target: string[], seen: Set<string>, value: string): void {
  const trimmed = value.trim();
  if (!trimmed || seen.has(trimmed)) return;
  seen.add(trimmed);
  target.push(trimmed);
}

function pushUniqueCategory(
  target: ImportMissingCategory[],
  seen: Set<string>,
  item: ImportMissingCategory,
): void {
  const key = `${item.path}\u0001${item.missingAt}\u0001${item.missingName}`;
  if (seen.has(key)) return;
  seen.add(key);
  target.push(item);
}

export async function analyzeImportRows(
  db: ImportAnalysisDb,
  rawRows: readonly Record<string, unknown>[],
  policy: 'error' | 'skip',
): Promise<ImportAnalysisResult> {
  const rows: ImportAnalysisRow[] = [];

  rawRows.forEach((raw, index) => {
    const row = excelRowOf(raw, index);
    const parsed = ProductImportRowSchema.safeParse(raw);
    if (!parsed.success) {
      rows.push({
        row,
        data: null,
        issues: mapZodIssues(parsed.error),
        duplicate: false,
        codeNorm: '',
        codeInvalid: false,
        brandOk: true,
        brandId: null,
        categoryId: null,
        unitId: null,
        dupKey: null,
        status: 'error',
      });
      return;
    }
    const data = parsed.data;
    rows.push({
      row,
      data,
      issues: [],
      duplicate: false,
      codeNorm: normalizeCodeInput(data.code),
      codeInvalid: false,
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
      status: 'valid',
    });
  });

  const categories = await db.category.findMany({
    select: { id: true, name: true, parentId: true },
  });
  const units = await db.unit.findMany({ select: { id: true, name: true, status: true } });
  const brands = await db.brand.findMany({ select: { id: true, name: true, status: true } });

  const unitByKey = new Map(units.map((unit) => [normalizeForDup(unit.name), unit]));
  const brandByKey = new Map(brands.map((brand) => [normalizeForDup(brand.name), brand]));
  const categoryIndex = new Map<string, bigint>();
  for (const category of categories) {
    categoryIndex.set(
      `${category.parentId ?? 0n}\u0001${normalizeForDup(category.name)}`,
      category.id,
    );
  }

  const missingBrands: string[] = [];
  const missingUnits: string[] = [];
  const missingCategories: ImportMissingCategory[] = [];
  const seenBrand = new Set<string>();
  const seenUnit = new Set<string>();
  const seenCategory = new Set<string>();

  const works = rows.filter(
    (row): row is ImportAnalysisRow & { data: ProductImportRowDto } => row.data != null,
  );

  for (const work of works) {
    const data = work.data;

    if (isMinGreaterThanMax(data.minStock, data.maxStock)) {
      addIssue(work.issues, 'error', '库存下限', ERR.PRODUCT.IMPORT_MIN_GT_MAX, '库存下限不能大于上限');
    }

    const segs = splitCategoryPath(data.categoryPath);
    const categoryShapeIssue = categoryPathShapeIssue(segs);
    if (categoryShapeIssue) {
      addIssue(work.issues, 'error', '分类', categoryShapeIssue.code, categoryShapeIssue.message);
    } else if (segs.length) {
      let parentId: bigint | null = null;
      let missingAt = 0;
      let missingName = '';
      for (let depth = 0; depth < segs.length; depth += 1) {
        const found = categoryIndex.get(
          `${parentId ?? 0n}\u0001${normalizeForDup(segs[depth])}`,
        );
        if (found === undefined) {
          missingAt = depth + 1;
          missingName = segs[depth];
          break;
        }
        parentId = found;
      }
      if (missingAt > 0) {
        addIssue(
          work.issues,
          'error',
          '分类',
          ERR.PRODUCT.CATEGORY_NOT_FOUND,
          `分类路径"${data.categoryPath}"不存在（第 ${missingAt} 级「${missingName}」缺失）`,
        );
        pushUniqueCategory(missingCategories, seenCategory, {
          path: data.categoryPath,
          missingAt,
          missingName,
        });
      } else {
        work.categoryId = parentId;
      }
    }

    const unit = unitByKey.get(normalizeForDup(data.unitName));
    if (!unit) {
      addIssue(
        work.issues,
        'error',
        '单位名称',
        ERR.PRODUCT.UNIT_NOT_FOUND,
        `单位"${data.unitName}"不存在，请先在单位管理中添加`,
      );
      pushUniqueStrings(missingUnits, seenUnit, data.unitName);
    } else if (unit.status === UNIT_STATUS.DISABLED) {
      addIssue(
        work.issues,
        'error',
        '单位名称',
        ERR.PRODUCT.UNIT_DISABLED,
        disabledMessage('单位', data.unitName),
      );
    } else {
      work.unitId = unit.id;
    }

    const brandName = data.brandName.trim();
    if (brandName) {
      const brand = brandByKey.get(normalizeForDup(brandName));
      if (!brand) {
        work.brandOk = false;
        addIssue(
          work.issues,
          'error',
          '品牌',
          ERR.PRODUCT.BRAND_NOT_FOUND,
          `品牌"${brandName}"不存在，请先在品牌管理中添加`,
        );
        pushUniqueStrings(missingBrands, seenBrand, brandName);
      } else if (brand.status === BRAND_STATUS.DISABLED) {
        work.brandOk = false;
        addIssue(
          work.issues,
          'error',
          '品牌',
          ERR.PRODUCT.BRAND_DISABLED,
          disabledMessage('品牌', brandName),
        );
      } else {
        work.brandId = brand.id;
      }
    }

    if (work.codeNorm && !work.codeInvalid) {
      try {
        assertCodeShape(work.codeNorm);
      } catch (e) {
        work.codeInvalid = true;
        addIssue(
          work.issues,
          'error',
          '编码',
          ERR.PRODUCT.CODE_INVALID,
          e instanceof BizException ? e.bizMessage : '编码不合法',
        );
      }
    }

    work.dupKey = work.brandOk
      ? dupKeyOf(data.name, data.spec.trim() || null, work.brandId)
      : null;
  }

  const codeValues = Array.from(
    new Set(
      works
        .filter((work) => work.codeNorm && !work.codeInvalid)
        .map((work) => work.codeNorm.toLowerCase()),
    ),
  );
  const usedCodes = new Set<string>();
  if (codeValues.length > 0) {
    const existing = await db.$queryRaw<Array<{ code: string }>>(
      Prisma.sql`SELECT "code" FROM "products" WHERE lower("code") IN (${Prisma.join(codeValues)})`,
    );
    for (const row of existing) usedCodes.add(row.code.toLowerCase());
  }

  const dupKeyValues = Array.from(
    new Set(works.filter((work) => work.dupKey != null).map((work) => work.dupKey as string)),
  );
  const existingDupKeys = new Set<string>();
  if (dupKeyValues.length > 0) {
    const existing = await db.$queryRaw<Array<{ dup_key: string }>>(
      Prisma.sql`SELECT "dup_key" FROM "products" WHERE "dup_key" IN (${Prisma.join(dupKeyValues)})`,
    );
    for (const row of existing) existingDupKeys.add(row.dup_key);
  }

  for (const work of works) {
    if (work.codeNorm && !work.codeInvalid) {
      const lower = work.codeNorm.toLowerCase();
      if (usedCodes.has(lower)) {
        addIssue(
          work.issues,
          'error',
          '编码',
          ERR.PRODUCT.CODE_EXISTS,
          `编码"${work.codeNorm}"已存在`,
        );
      }
    }

    if (work.dupKey != null && existingDupKeys.has(work.dupKey)) {
      if (policy === 'skip') {
        addIssue(
          work.issues,
          'warning',
          '商品名称',
          ERR.PRODUCT.NAME_DUPLICATED,
          '已存在同名同规格商品，将跳过该行',
        );
      } else {
        addIssue(
          work.issues,
          'error',
          '商品名称',
          ERR.PRODUCT.NAME_DUPLICATED,
          '已存在同名同规格商品，请修改规格/品牌，或改用跳过策略',
        );
      }
      work.duplicate = true;
      if (work.dupKey != null) {
        work.duplicateKind = 'name';
        work.duplicateKey = work.dupKey;
      }
    }
  }

  const fileDups = detectFileDuplicates(
    works.map((work) => ({
      row: work.row,
      nameKey: fileDupKeyOf(work.data.name, work.data.spec, work.data.brandName),
      codeKey: work.codeNorm && !work.codeInvalid ? work.codeNorm.toLowerCase() : null,
      eligible: !importRowHasError(work.issues) && !importRowHasWarning(work.issues),
    })),
  );
  fileDups.nameGroups.forEach((group) => {
    group.forEach((index, position) => {
      if (policy === 'skip' && position === 0) return;
      const work = works[index];
      const others = group
        .filter((other) => other !== index)
        .map((other) => works[other].row)
        .sort((a, b) => a - b);
      work.duplicate = true;
      work.duplicateKind = 'name';
      work.duplicateKey = work.dupKey ?? undefined;
      addIssue(
        work.issues,
        policy === 'skip' ? 'warning' : 'error',
        '商品名称',
        ERR.PRODUCT.IMPORT_DUP_IN_FILE,
        `与文件内第 ${others.join('、')} 行重名（同名同规格同品牌）${
          policy === 'skip' ? '，将跳过' : '，请合并或修正'
        }`,
      );
    });
  });
  fileDups.codeRows.forEach((prevRow, index) => {
    const work = works[index];
    work.duplicate = true;
    work.duplicateKind = 'code';
    work.duplicateKey = work.codeNorm.toLowerCase();
    addIssue(
      work.issues,
      policy === 'skip' ? 'warning' : 'error',
      '编码',
      ERR.PRODUCT.CODE_EXISTS,
      `与文件内第 ${prevRow} 行编码重复${policy === 'skip' ? '，将跳过' : ''}`,
    );
  });

  for (const row of rows) {
    const hasError = importRowHasError(row.issues);
    const hasWarning = importRowHasWarning(row.issues);
    row.status = hasError ? 'error' : hasWarning ? 'warning' : 'valid';
  }

  const valid = rows.filter((row) => row.status === 'valid').length;
  const warning = rows.filter((row) => row.status === 'warning').length;
  const error = rows.filter((row) => row.status === 'error').length;

  return {
    rows,
    missing: {
      brands: missingBrands,
      units: missingUnits,
      categories: missingCategories,
    },
    summary: {
      total: rows.length,
      valid,
      warning,
      error,
      missingBrands: missingBrands.length,
      missingUnits: missingUnits.length,
      missingCategories: missingCategories.length,
    },
  };
}
