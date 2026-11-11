import { Injectable } from '@nestjs/common';
import {
  BRAND_STATUS,
  ERR,
  ProductImportRowSchema,
  UNIT_STATUS,
  normalizeCodeInput,
  type ImportMissingCategory,
  type ImportRowValidation,
  type ImportValidateRequest,
  type ImportValidateResult,
  type ProductImportRowDto,
} from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { assertCodeShape, dupKeyOf } from '../item/product-shared.js';
import { normalizeForDup } from '../../../common/utils/name-dup.js';
import { disabledMessage } from '../master-data/master-data-shared.js';
import {
  categoryPathShapeIssue,
  detectFileCodeDuplicates,
  excelRowOf,
  fileDupKeyOf,
  isMinGreaterThanMax,
  mapZodIssues,
  splitCategoryPath,
} from './import-rules.js';

interface WorkItem {
  data: ProductImportRowDto;
  result: ImportRowValidation;
  codeNorm: string;
  codeInvalid: boolean;
  brandOk: boolean;
  dupKey: string | null;
}

function addIssue(
  result: ImportRowValidation,
  severity: 'error' | 'warning',
  column: string,
  code: string,
  message: string,
): void {
  result.issues.push({ severity, column, code, message });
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

@Injectable()
export class ProductImportValidateService {
  constructor(private readonly prisma: PrismaService) {}

  async validate(dto: ImportValidateRequest): Promise<ImportValidateResult> {
    const policy = dto.options?.duplicatePolicy ?? 'error';

    const rows: ImportRowValidation[] = [];
    const items: Array<{ data: ProductImportRowDto; result: ImportRowValidation }> = [];

    dto.rows.forEach((raw, i) => {
      const row = excelRowOf(raw, i);
      const parsed = ProductImportRowSchema.safeParse(raw);
      if (!parsed.success) {
        rows.push({ row, status: 'error', issues: mapZodIssues(parsed.error) });
        return;
      }
      const data = parsed.data;
      const result: ImportRowValidation = {
        row,
        status: 'valid',
        issues: [],
        preview: {
          name: data.name,
          code: normalizeCodeInput(data.code),
          categoryPath: data.categoryPath,
          brandName: data.brandName,
          unitName: data.unitName,
          salePrice: data.salePrice,
        },
      };
      rows.push(result);
      items.push({ data, result });
    });

    this.markFileDuplicates(items, policy);

    const [categories, units, brands] = await Promise.all([
      this.prisma.category.findMany({ select: { id: true, name: true, parentId: true } }),
      this.prisma.unit.findMany({ select: { id: true, name: true, status: true } }),
      this.prisma.brand.findMany({ select: { id: true, name: true, status: true } }),
    ]);

    const unitByKey = new Map(units.map((u) => [normalizeForDup(u.name), u]));
    const brandByKey = new Map(brands.map((b) => [normalizeForDup(b.name), b]));
    const categoryIndex = new Map<string, bigint>();
    for (const c of categories) {
      categoryIndex.set(`${c.parentId ?? 0n}\u0001${normalizeForDup(c.name)}`, c.id);
    }

    const missingBrands: string[] = [];
    const missingUnits: string[] = [];
    const missingCategories: ImportMissingCategory[] = [];
    const seenBrand = new Set<string>();
    const seenUnit = new Set<string>();
    const seenCategory = new Set<string>();

    const works: WorkItem[] = [];

    for (const it of items) {
      const { data, result } = it;
      let codeInvalid = false;
      const codeNorm = normalizeCodeInput(data.code);

      if (isMinGreaterThanMax(data.minStock, data.maxStock)) {
        addIssue(result, 'error', '库存下限', ERR.PRODUCT.IMPORT_MIN_GT_MAX, '库存下限不能大于上限');
      }

      const segs = splitCategoryPath(data.categoryPath);
      const categoryShapeIssue = categoryPathShapeIssue(segs);
      if (categoryShapeIssue) {
        addIssue(result, 'error', '分类', categoryShapeIssue.code, categoryShapeIssue.message);
      } else if (segs.length) {
        let parentId: bigint | null = null;
        let missingAt = 0;
        let missingName = '';
        for (let s = 0; s < segs.length; s += 1) {
          const found = categoryIndex.get(`${parentId ?? 0n}\u0001${normalizeForDup(segs[s])}`);
          if (found === undefined) {
            missingAt = s + 1;
            missingName = segs[s];
            break;
          }
          parentId = found;
        }
        if (missingAt > 0) {
          addIssue(
            result,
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
        }
      }

      const unit = unitByKey.get(normalizeForDup(data.unitName));
      if (!unit) {
        addIssue(
          result,
          'error',
          '单位名称',
          ERR.PRODUCT.UNIT_NOT_FOUND,
          `单位"${data.unitName}"不存在，请先在单位管理中添加`,
        );
        pushUniqueStrings(missingUnits, seenUnit, data.unitName);
      } else if (unit.status === UNIT_STATUS.DISABLED) {
        addIssue(result, 'error', '单位名称', ERR.PRODUCT.UNIT_DISABLED, disabledMessage('单位', data.unitName));
      }

      let brandId: bigint | null = null;
      let brandOk = true;
      const brandName = data.brandName.trim();
      if (brandName) {
        const brand = brandByKey.get(normalizeForDup(brandName));
        if (!brand) {
          brandOk = false;
          addIssue(
            result,
            'error',
            '品牌',
            ERR.PRODUCT.BRAND_NOT_FOUND,
            `品牌"${brandName}"不存在，请先在品牌管理中添加`,
          );
          pushUniqueStrings(missingBrands, seenBrand, brandName);
        } else if (brand.status === BRAND_STATUS.DISABLED) {
          brandOk = false;
          addIssue(result, 'error', '品牌', ERR.PRODUCT.BRAND_DISABLED, disabledMessage('品牌', brandName));
        } else {
          brandId = brand.id;
        }
      }

      if (codeNorm && !codeInvalid) {
        try {
          assertCodeShape(codeNorm);
        } catch (e) {
          codeInvalid = true;
          const message = e instanceof BizException ? e.bizMessage : '编码不合法';
          addIssue(result, 'error', '编码', ERR.PRODUCT.CODE_INVALID, message);
        }
      }

      const dupKey = brandOk ? dupKeyOf(data.name, data.spec.trim() || null, brandId) : null;

      works.push({ data, result, codeNorm, codeInvalid, brandOk, dupKey });
    }

    const codeValues = Array.from(
      new Set(
        works
          .filter((w) => w.codeNorm && !w.codeInvalid)
          .map((w) => w.codeNorm.toLowerCase()),
      ),
    );
    const usedCodes = new Set<string>();
    if (codeValues.length > 0) {
      const existing = await this.prisma.$queryRaw<Array<{ code: string }>>(
        Prisma.sql`SELECT "code" FROM "products" WHERE lower("code") IN (${Prisma.join(codeValues)})`,
      );
      for (const row of existing) usedCodes.add(row.code.toLowerCase());
    }

    const dupKeyValues = Array.from(
      new Set(works.filter((w) => w.dupKey != null).map((w) => w.dupKey as string)),
    );
    const existingDupKeys = new Set<string>();
    if (dupKeyValues.length > 0) {
      const existing = await this.prisma.$queryRaw<Array<{ dup_key: string }>>(
        Prisma.sql`SELECT "dup_key" FROM "products" WHERE "dup_key" IN (${Prisma.join(dupKeyValues)})`,
      );
      for (const row of existing) existingDupKeys.add(row.dup_key);
    }

    const fileCodeDup = detectFileCodeDuplicates(
      works.map((w) => ({ row: w.result.row, codeNorm: w.codeNorm, codeInvalid: w.codeInvalid })),
    );
    works.forEach((w, workIndex) => {
      if (w.codeNorm && !w.codeInvalid) {
        const lower = w.codeNorm.toLowerCase();
        if (usedCodes.has(lower)) {
          addIssue(w.result, 'error', '编码', ERR.PRODUCT.CODE_EXISTS, `编码"${w.codeNorm}"已存在`);
        }
        const prevRow = fileCodeDup.get(workIndex);
        if (prevRow != null) {
          addIssue(
            w.result,
            'error',
            '编码',
            ERR.PRODUCT.CODE_EXISTS,
            `与文件内第 ${prevRow} 行编码重复`,
          );
        }
      }

      if (w.dupKey != null && existingDupKeys.has(w.dupKey)) {
        if (policy === 'skip') {
          addIssue(
            w.result,
            'warning',
            '商品名称',
            ERR.PRODUCT.NAME_DUPLICATED,
            '已存在同名同规格商品，提交时将跳过该行',
          );
        } else {
          addIssue(
            w.result,
            'error',
            '商品名称',
            ERR.PRODUCT.NAME_DUPLICATED,
            '已存在同名同规格商品，请修改规格/品牌，或改用跳过策略',
          );
        }
      }
    });

    for (const w of works) {
      const hasError = w.result.issues.some((i) => i.severity === 'error');
      const hasWarning = w.result.issues.some((i) => i.severity === 'warning');
      w.result.status = hasError ? 'error' : hasWarning ? 'warning' : 'valid';
    }

    rows.sort((a, b) => a.row - b.row);

    const valid = rows.filter((r) => r.status === 'valid').length;
    const warning = rows.filter((r) => r.status === 'warning').length;
    const error = rows.filter((r) => r.status === 'error').length;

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

  private markFileDuplicates(
    items: Array<{ data: ProductImportRowDto; result: ImportRowValidation }>,
    policy: 'error' | 'skip',
  ): void {
    const groups = new Map<string, ImportRowValidation[]>();
    for (const it of items) {
      const key = fileDupKeyOf(it.data.name, it.data.spec, it.data.brandName);
      const arr = groups.get(key);
      if (arr) arr.push(it.result);
      else groups.set(key, [it.result]);
    }
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      group.forEach((result, index) => {
        if (policy === 'skip' && index === 0) return;
        const others = group
          .filter((x) => x !== result)
          .map((x) => x.row)
          .sort((a, b) => a - b);
        addIssue(
          result,
          policy === 'skip' ? 'warning' : 'error',
          '商品名称',
          ERR.PRODUCT.IMPORT_DUP_IN_FILE,
          `与文件内第 ${others.join('、')} 行重名（同名同规格同品牌）${policy === 'skip' ? '，已跳过' : '，请合并或修正'}`,
        );
      });
    }
  }
}
