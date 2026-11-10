import { z } from 'zod';
import { defineEndpoint } from '../../core/endpoint.js';
import { countField } from '../../core/number-field.js';
import { PRODUCT_IMPORT_COMMIT_CHUNK } from './constants.js';
import { ImportIssueSchema } from './error.js';
import { ImportOptionsSchema } from './options.js';

// 提交（幂等分片）：每片 ≤500 行，带 idempotencyKey；返回每行 imported/failed/skipped 与 productId/code。

export const ImportCommitRequestSchema = z.object({
  rows: z
    .array(z.record(z.string(), z.unknown()))
    .min(1, '没有可提交的数据')
    .max(
      PRODUCT_IMPORT_COMMIT_CHUNK,
      `单片最多提交 ${PRODUCT_IMPORT_COMMIT_CHUNK} 行，请拆分后分批提交`,
    ),
  options: ImportOptionsSchema,
  idempotencyKey: z.string().min(1, '缺少幂等键').max(255, '幂等键过长'),
});
export type ImportCommitRequest = z.infer<typeof ImportCommitRequestSchema>;

export const ImportRowCommitStatusSchema = z.enum(['imported', 'failed', 'skipped']);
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
