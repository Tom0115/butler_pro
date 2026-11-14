import {
  BRAND_STATUS,
  ERR,
  UNIT_STATUS,
  type ImportMissingCategory,
  type ImportMissingMasterData,
  type ProductImportRowDto,
} from '@butler/api-contracts';
import type { Prisma } from '../../../generated/prisma-client/client.js';
import { normalizeForDup } from '../../../common/utils/name-dup.js';
import { disabledMessage } from '../master-data/master-data-shared.js';
import { categoryPathShapeIssue, splitCategoryPath } from './import-rules.js';
import type { ImportAnalysisRow } from './product-import-analysis.js';

type ImportMasterDataDb = Pick<Prisma.TransactionClient, 'category' | 'unit' | 'brand'>;
type WorkRow = ImportAnalysisRow & { data: ProductImportRowDto };

export interface ImportMasterDataIndex {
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
  target: ImportMissingCategory[],
  seen: Set<string>,
  item: ImportMissingCategory,
): void {
  const key = `${item.path}\u0001${item.missingAt}\u0001${item.missingName}`;
  if (seen.has(key)) return;
  seen.add(key);
  target.push(item);
}

export async function loadImportMasterData(db: ImportMasterDataDb): Promise<ImportMasterDataIndex> {
  const categories = await db.category.findMany({
    select: { id: true, name: true, parentId: true },
  });
  const units = await db.unit.findMany({ select: { id: true, name: true, status: true } });
  const brands = await db.brand.findMany({ select: { id: true, name: true, status: true } });

  const categoryIndex = new Map<string, bigint>();
  for (const category of categories) {
    categoryIndex.set(
      `${category.parentId ?? 0n}\u0001${normalizeForDup(category.name)}`,
      category.id,
    );
  }
  return {
    categoryIndex,
    unitByKey: new Map(units.map((unit) => [normalizeForDup(unit.name), unit])),
    brandByKey: new Map(brands.map((brand) => [normalizeForDup(brand.name), brand])),
  };
}

export function applyMasterDataValidation(
  work: WorkRow,
  index: ImportMasterDataIndex,
  missing: ImportMissingMasterData,
  seen: { brands: Set<string>; units: Set<string>; categories: Set<string> },
): void {
  const data = work.data;
  const segs = splitCategoryPath(data.categoryPath);
  const categoryShapeIssue = categoryPathShapeIssue(segs);
  if (categoryShapeIssue) {
    work.issues.push({
      severity: 'error',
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
        severity: 'error',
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
      severity: 'error',
      column: '单位名称',
      code: ERR.PRODUCT.UNIT_NOT_FOUND,
      message: `单位"${data.unitName}"不存在，请先在单位管理中添加`,
    });
    pushUniqueStrings(missing.units, seen.units, data.unitName);
  } else if (unit.status === UNIT_STATUS.DISABLED) {
    work.issues.push({
      severity: 'error',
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
      severity: 'error',
      column: '品牌',
      code: ERR.PRODUCT.BRAND_NOT_FOUND,
      message: `品牌"${brandName}"不存在，请先在品牌管理中添加`,
    });
    pushUniqueStrings(missing.brands, seen.brands, brandName);
  } else if (brand.status === BRAND_STATUS.DISABLED) {
    work.brandOk = false;
    work.issues.push({
      severity: 'error',
      column: '品牌',
      code: ERR.PRODUCT.BRAND_DISABLED,
      message: disabledMessage('品牌', brandName),
    });
  } else {
    work.brandId = brand.id;
  }
}
