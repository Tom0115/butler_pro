import { z } from 'zod';
import { defineEndpoint } from '../../core/endpoint.js';

// 旧版一次性导入端点（POST /product/import）契约：灰度验收后下线；保留以兼容旧前端、旧服务与既有测试。

export const PRODUCT_IMPORT_LEGACY_ROWS_MAX = 300;

export const ProductImportSchema = z.object({
  rows: z
    .array(z.record(z.string(), z.unknown()))
    .min(1, '没有可导入的数据')
    .max(
      PRODUCT_IMPORT_LEGACY_ROWS_MAX,
      `一次最多导入 ${PRODUCT_IMPORT_LEGACY_ROWS_MAX} 行，请拆分后分批导入`,
    ),
});
export type ProductImportDto = z.infer<typeof ProductImportSchema>;

export const ProductImportResultSchema = z.object({
  results: z.array(
    z.object({
      row: z.number(),
      name: z.string(),
      code: z.string().nullable(),
      success: z.boolean(),
      message: z.string(),
    }),
  ),
  successCount: z.number(),
  failCount: z.number(),
});
export type ProductImportResult = z.infer<typeof ProductImportResultSchema>;

export const productImportContract = defineEndpoint('POST', '/product/import', {
  body: ProductImportSchema,
  response: ProductImportResultSchema,
});
