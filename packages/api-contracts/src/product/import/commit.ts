import { z } from 'zod';
import { defineEndpoint } from '../../core/endpoint.js';
import { countField } from '../../core/number-field.js';
import { PRODUCT_IMPORT_COMMIT_CHUNK } from './constants.js';
import { ImportIssueSchema } from './error.js';
import { ImportOptionsSchema } from './options.js';

// 提交（分片）：每片 ≤200 行；返回每行 imported/failed/skipped 与 productId/code。

export const ImportCommitRequestSchema = z.object({
  rows: z
    .array(z.record(z.string(), z.unknown()))
    .min(1, '没有可提交的数据')
    .max(
      PRODUCT_IMPORT_COMMIT_CHUNK,
      `单片最多提交 ${PRODUCT_IMPORT_COMMIT_CHUNK} 行，请拆分后分批提交`,
    ),
  options: ImportOptionsSchema,
});
export type ImportCommitRequest = z.infer<typeof ImportCommitRequestSchema>;

export const IMPORT_ROW_COMMIT_STATUS = {
  IMPORTED: 'imported',
  FAILED: 'failed',
  SKIPPED: 'skipped',
} as const;

export const ImportRowCommitStatusSchema = z.enum([
  IMPORT_ROW_COMMIT_STATUS.IMPORTED,
  IMPORT_ROW_COMMIT_STATUS.FAILED,
  IMPORT_ROW_COMMIT_STATUS.SKIPPED,
]);
export type ImportRowCommitStatus = z.infer<typeof ImportRowCommitStatusSchema>;

export const ImportRowCommitResultSchema = z.object({
  row: countField('行号'),
  status: ImportRowCommitStatusSchema,
  code: z.string().nullable(),
  productId: z.string().nullable(),
  issues: z.array(ImportIssueSchema),
});
export type ImportRowCommitResult = z.infer<typeof ImportRowCommitResultSchema>;

export const ImportCommitSummarySchema = z.object({
  total: countField('总数'),
  imported: countField('导入数'),
  failed: countField('失败数'),
  skipped: countField('跳过数'),
});
export type ImportCommitSummary = z.infer<typeof ImportCommitSummarySchema>;

export const ImportCommitResultSchema = z.object({
  results: z.array(ImportRowCommitResultSchema),
  summary: ImportCommitSummarySchema,
});
export type ImportCommitResult = z.infer<typeof ImportCommitResultSchema>;

export const productImportCommitContract = defineEndpoint('POST', '/product/import/commit', {
  body: ImportCommitRequestSchema,
  response: ImportCommitResultSchema,
});
