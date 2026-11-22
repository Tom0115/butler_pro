import { z } from 'zod';
import { defineEndpoint } from '../../core/endpoint.js';
import { countField } from '../../core/number-field.js';
import { PRODUCT_IMPORT_ROWS_MAX } from './constants.js';
import { ImportIssueDtoSchema } from './error.js';
import { ImportOptionsInputSchema } from './options.js';

// 预检（只读）：整文件一次，返回每行 status+issues、缺失主数据清单与汇总。文件内跨行查重在此完成。

export const ImportValidateRequestSchema = z.object({
  rows: z
    .array(z.record(z.string(), z.unknown()))
    .min(1, '没有可导入的数据')
    .max(PRODUCT_IMPORT_ROWS_MAX, `一次最多导入 ${PRODUCT_IMPORT_ROWS_MAX} 行，请拆分后分批导入`),
  options: ImportOptionsInputSchema.optional(),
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

export const ImportRowPreviewDtoSchema = z.object({
  name: z.string(),
  code: z.string(),
  categoryPath: z.string(),
  brandName: z.string(),
  unitName: z.string(),
  salePrice: z.string(),
});
export type ImportRowPreviewDto = z.infer<typeof ImportRowPreviewDtoSchema>;

export const ImportRowValidationDtoSchema = z.object({
  row: countField('行号'),
  status: ImportRowStatusSchema,
  preview: ImportRowPreviewDtoSchema.optional(),
  issues: z.array(ImportIssueDtoSchema),
});
export type ImportRowValidationDto = z.infer<typeof ImportRowValidationDtoSchema>;

export const ImportMissingCategoryDtoSchema = z.object({
  path: z.string(),
  missingAt: countField('缺失层级'),
  missingName: z.string(),
});
export type ImportMissingCategoryDto = z.infer<typeof ImportMissingCategoryDtoSchema>;

export const ImportMissingMasterDataDtoSchema = z.object({
  brands: z.array(z.string()),
  units: z.array(z.string()),
  categories: z.array(ImportMissingCategoryDtoSchema),
});
export type ImportMissingMasterDataDto = z.infer<typeof ImportMissingMasterDataDtoSchema>;

export const ImportValidateSummaryDtoSchema = z.object({
  total: countField('总数'),
  valid: countField('有效数'),
  warning: countField('警告数'),
  error: countField('错误数'),
  missingBrands: countField('缺失品牌数'),
  missingUnits: countField('缺失单位数'),
  missingCategories: countField('缺失分类数'),
});
export type ImportValidateSummaryDto = z.infer<typeof ImportValidateSummaryDtoSchema>;

export const ImportValidateResultSchema = z.object({
  rows: z.array(ImportRowValidationDtoSchema),
  missing: ImportMissingMasterDataDtoSchema,
  summary: ImportValidateSummaryDtoSchema,
  validatedAt: z.string().optional(),
});
export type ImportValidateResult = z.infer<typeof ImportValidateResultSchema>;

export const productImportValidateContract = defineEndpoint('POST', '/product/import/validate', {
  body: ImportValidateRequestSchema,
  response: ImportValidateResultSchema,
});
