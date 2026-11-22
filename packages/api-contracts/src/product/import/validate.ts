import { z } from 'zod';
import { defineEndpoint } from '../../core/endpoint.js';
import { countField } from '../../core/number-field.js';
import { PRODUCT_IMPORT_ROWS_MAX } from './constants.js';
import { ImportIssueSchema } from './error.js';
import { ImportOptionsSchema } from './options.js';

// 预检（只读）：整文件一次，返回每行 status+issues、缺失主数据清单与汇总。文件内跨行查重在此完成。

export const ImportValidateRequestSchema = z.object({
  rows: z
    .array(z.record(z.string(), z.unknown()))
    .min(1, '没有可导入的数据')
    .max(PRODUCT_IMPORT_ROWS_MAX, `一次最多导入 ${PRODUCT_IMPORT_ROWS_MAX} 行，请拆分后分批导入`),
  options: ImportOptionsSchema.optional(),
});
export type ImportValidateRequest = z.infer<typeof ImportValidateRequestSchema>;

export const IMPORT_ROW_STATUS = {
  VALID: 'valid',
  WARNING: 'warning',
  ERROR: 'error',
} as const;

export const ImportRowStatusSchema = z.enum([
  IMPORT_ROW_STATUS.VALID,
  IMPORT_ROW_STATUS.WARNING,
  IMPORT_ROW_STATUS.ERROR,
]);
export type ImportRowStatus = z.infer<typeof ImportRowStatusSchema>;

export const ImportRowPreviewSchema = z.object({
  name: z.string(),
  code: z.string(),
  categoryPath: z.string(),
  brandName: z.string(),
  unitName: z.string(),
  salePrice: z.string(),
});
export type ImportRowPreview = z.infer<typeof ImportRowPreviewSchema>;

export const ImportRowValidationSchema = z.object({
  row: countField('行号'),
  status: ImportRowStatusSchema,
  preview: ImportRowPreviewSchema.optional(),
  issues: z.array(ImportIssueSchema),
});
export type ImportRowValidation = z.infer<typeof ImportRowValidationSchema>;

export const ImportMissingCategorySchema = z.object({
  path: z.string(),
  missingAt: countField('缺失层级'),
  missingName: z.string(),
});
export type ImportMissingCategory = z.infer<typeof ImportMissingCategorySchema>;

export const ImportMissingMasterDataSchema = z.object({
  brands: z.array(z.string()),
  units: z.array(z.string()),
  categories: z.array(ImportMissingCategorySchema),
});
export type ImportMissingMasterData = z.infer<typeof ImportMissingMasterDataSchema>;

export const ImportValidateSummarySchema = z.object({
  total: countField('总数'),
  valid: countField('有效数'),
  warning: countField('警告数'),
  error: countField('错误数'),
  missingBrands: countField('缺失品牌数'),
  missingUnits: countField('缺失单位数'),
  missingCategories: countField('缺失分类数'),
});
export type ImportValidateSummary = z.infer<typeof ImportValidateSummarySchema>;

export const ImportValidateResultSchema = z.object({
  rows: z.array(ImportRowValidationSchema),
  missing: ImportMissingMasterDataSchema,
  summary: ImportValidateSummarySchema,
  validatedAt: z.string().optional(),
});
export type ImportValidateResult = z.infer<typeof ImportValidateResultSchema>;

export const productImportValidateContract = defineEndpoint('POST', '/product/import/validate', {
  body: ImportValidateRequestSchema,
  response: ImportValidateResultSchema,
});
