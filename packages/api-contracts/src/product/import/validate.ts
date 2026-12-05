import { z } from 'zod';
import { countField } from '../../core/number-field.js';
import { PRODUCT_IMPORT_ROWS_MAX } from './constants.js';
import { ImportIssueDtoSchema } from './error.js';
import { ImportOptionsInputSchema } from './options.js';

// ---------------- 请求 ----------------

export const ImportValidateRequestSchema = z.strictObject({
  rows: z
    .array(z.record(z.string(), z.unknown()))
    .min(1, '没有可导入的数据')
    .max(PRODUCT_IMPORT_ROWS_MAX, `一次最多导入 ${PRODUCT_IMPORT_ROWS_MAX} 行，请拆分后分批导入`),
  options: ImportOptionsInputSchema.optional(),
});
export type ImportValidateRequest = z.infer<typeof ImportValidateRequestSchema>;

// ---------------- 常量 ----------------

export const IMPORT_ROW_STATUS = {
  VALID: 'valid',
  WARNING: 'warning',
  ERROR: 'error',
} as const;

const importRowStatusSchema = z.enum([
  IMPORT_ROW_STATUS.VALID,
  IMPORT_ROW_STATUS.WARNING,
  IMPORT_ROW_STATUS.ERROR,
]);
export type ImportRowStatus = z.infer<typeof importRowStatusSchema>;

// ---------------- DTO（读） ----------------

const importRowPreviewDtoSchema = z.object({
  name: z.string(),
  code: z.string(),
  categoryPath: z.string(),
  brandName: z.string(),
  unitName: z.string(),
  salePrice: z.string(),
});
export type ImportRowPreviewDto = z.infer<typeof importRowPreviewDtoSchema>;

const importRowValidationDtoSchema = z.object({
  row: countField('行号'),
  status: importRowStatusSchema,
  preview: importRowPreviewDtoSchema.optional(),
  issues: z.array(ImportIssueDtoSchema),
});
export type ImportRowValidationDto = z.infer<typeof importRowValidationDtoSchema>;

const importMissingCategoryDtoSchema = z.object({
  path: z.string(),
  missingAt: countField('缺失层级'),
  missingName: z.string(),
});
export type ImportMissingCategoryDto = z.infer<typeof importMissingCategoryDtoSchema>;

const importMissingDictionaryDtoSchema = z.object({
  brands: z.array(z.string()),
  units: z.array(z.string()),
  categories: z.array(importMissingCategoryDtoSchema),
});
export type ImportMissingDictionaryDto = z.infer<typeof importMissingDictionaryDtoSchema>;

const importValidateSummaryDtoSchema = z.object({
  total: countField('总数'),
  valid: countField('有效数'),
  warning: countField('警告数'),
  error: countField('错误数'),
  missingBrands: countField('缺失品牌数'),
  missingUnits: countField('缺失单位数'),
  missingCategories: countField('缺失分类数'),
});

export const ImportValidateResultSchema = z.object({
  rows: z.array(importRowValidationDtoSchema),
  missing: importMissingDictionaryDtoSchema,
  summary: importValidateSummaryDtoSchema,
  validatedAt: z.string().optional(),
});
export type ImportValidateResult = z.infer<typeof ImportValidateResultSchema>;
