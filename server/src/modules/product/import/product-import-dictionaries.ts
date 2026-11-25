import {
  BRAND_STATUS,
  ERR,
  IMPORT_ISSUE_SEVERITY,
  UNIT_STATUS,
  type ImportMissingCategoryDto,
  type ImportMissingDictionaryDto,
  type ProductImportRowDto,
} from '@butler/api-contracts';
import type { Prisma } from '../../../generated/prisma-client/client.js';
import { normalizeForDup } from '../../../common/utils/name-dup.js';
import { disabledMessage } from '../../../common/utils/disabled-message.js';
import { categoryPathShapeIssue, splitCategoryPath } from './import-rules.js';
import type { ImportAnalysisRow } from './product-import-analysis.js';

type ImportDictionaryDb = Pick<Prisma.TransactionClient, '$queryRaw'>;
type WorkRow = ImportAnalysisRow & { data: ProductImportRowDto };

export interface ImportDictionaryIndex {
  categoryIndex: Map<string, bigint>;
  unitByKey: Map<string, { id: bigint; name: string; status: string }>;
  brandByKey: Map<string, { id: bigint; name: string; status: string }>;
}

function pushUniqueStrings(target: string[], seen: Set<string>, value: string): void {
  const trimmed = value.trim();
  if (!trimmed || seen.has(trimmed)) return;
  seen.add(trimmed);
  target.push(trimmed);
}

function pushUniqueCategory(
  target: ImportMissingCategoryDto[],
  seen: Set<string>,
  item: ImportMissingCategoryDto,
): void {
  const key = `${item.path}\u0001${item.missingAt}\u0001${item.missingName}`;
  if (seen.has(key)) return;
  seen.add(key);
  target.push(item);
}

type ImportDictionaryRow = {
  kind: 'category' | 'unit' | 'brand';
  id: bigint;
  name: string;
  parentId: bigint | null;
  status: string | null;
};

export async function loadImportDictionary(db: ImportDictionaryDb): Promise<ImportDictionaryIndex> {
  const rows = await db.$queryRaw<ImportDictionaryRow[]>`
    SELECT 'category'::text AS kind, id, name, parent_id AS "parentId", NULL::text AS status
    FROM categories
    UNION ALL
    SELECT 'unit'::text AS kind, id, name, NULL::bigint AS "parentId", status::text AS status
    FROM units
    UNION ALL
    SELECT 'brand'::text AS kind, id, name, NULL::bigint AS "parentId", status::text AS status
    FROM brands
  `;

  const categoryIndex = new Map<string, bigint>();
  const unitByKey = new Map<string, { id: bigint; name: string; status: string }>();
  const brandByKey = new Map<string, { id: bigint; name: string; status: string }>();
  for (const row of rows) {
    if (row.kind === 'category') {
      categoryIndex.set(
        `${row.parentId ?? 0n}\u0001${normalizeForDup(row.name)}`,
        row.id,
      );
    } else if (row.kind === 'unit') {
      unitByKey.set(normalizeForDup(row.name), {
        id: row.id,
        name: row.name,
        status: row.status ?? UNIT_STATUS.ENABLED,
      });
    } else {
      brandByKey.set(normalizeForDup(row.name), {
        id: row.id,
        name: row.name,
        status: row.status ?? BRAND_STATUS.ENABLED,
      });
    }
  }
  return { categoryIndex, unitByKey, brandByKey };
}

export function applyDictionaryValidation(
  work: WorkRow,
  index: ImportDictionaryIndex,
  missing: ImportMissingDictionaryDto,
  seen: { brands: Set<string>; units: Set<string>; categories: Set<string> },
): void {
  const data = work.data;
  const segs = splitCategoryPath(data.categoryPath);
  const categoryShapeIssue = categoryPathShapeIssue(segs);
  if (categoryShapeIssue) {
    work.issues.push({
      severity: IMPORT_ISSUE_SEVERITY.ERROR,
      column: '分类',
      code: categoryShapeIssue.code,
      message: categoryShapeIssue.message,
    });
  } else if (segs.length) {
    let parentId: bigint | null = null;
    let missingAt = 0;
    let missingName = '';
    for (let depth = 0; depth < segs.length; depth += 1) {
      const found = index.categoryIndex.get(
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
      work.issues.push({
        severity: IMPORT_ISSUE_SEVERITY.ERROR,
        column: '分类',
        code: ERR.PRODUCT.CATEGORY_NOT_FOUND,
        message: `分类路径"${data.categoryPath}"不存在（第 ${missingAt} 级「${missingName}」缺失）`,
      });
      pushUniqueCategory(missing.categories, seen.categories, {
        path: data.categoryPath,
        missingAt,
        missingName,
      });
    } else {
      work.categoryId = parentId;
    }
  }

  const unit = index.unitByKey.get(normalizeForDup(data.unitName));
  if (!unit) {
    work.issues.push({
      severity: IMPORT_ISSUE_SEVERITY.ERROR,
      column: '单位名称',
      code: ERR.PRODUCT.UNIT_NOT_FOUND,
      message: `单位"${data.unitName}"不存在，请先在单位管理中添加`,
    });
    pushUniqueStrings(missing.units, seen.units, data.unitName);
  } else if (unit.status === UNIT_STATUS.DISABLED) {
    work.issues.push({
      severity: IMPORT_ISSUE_SEVERITY.ERROR,
      column: '单位名称',
      code: ERR.PRODUCT.UNIT_DISABLED,
      message: disabledMessage('单位', data.unitName),
    });
  } else {
    work.unitId = unit.id;
  }

  const brandName = data.brandName.trim();
  if (!brandName) return;
  const brand = index.brandByKey.get(normalizeForDup(brandName));
  if (!brand) {
    work.brandOk = false;
    work.issues.push({
      severity: IMPORT_ISSUE_SEVERITY.ERROR,
      column: '品牌',
      code: ERR.PRODUCT.BRAND_NOT_FOUND,
      message: `品牌"${brandName}"不存在，请先在品牌管理中添加`,
    });
    pushUniqueStrings(missing.brands, seen.brands, brandName);
  } else if (brand.status === BRAND_STATUS.DISABLED) {
    work.brandOk = false;
    work.issues.push({
      severity: IMPORT_ISSUE_SEVERITY.ERROR,
      column: '品牌',
      code: ERR.PRODUCT.BRAND_DISABLED,
      message: disabledMessage('品牌', brandName),
    });
  } else {
    work.brandId = brand.id;
  }
}
