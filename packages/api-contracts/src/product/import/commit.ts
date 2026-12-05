import { z } from 'zod';
import { countField } from '../../core/number-field.js';
import { PRODUCT_IMPORT_COMMIT_CHUNK } from './constants.js';
import { ImportIssueDtoSchema } from './error.js';
import { ImportOptionsInputSchema } from './options.js';

// ---------------- 请求 ----------------

export const ImportCommitRequestSchema = z.strictObject({
  rows: z
    .array(z.record(z.string(), z.unknown()))
    .min(1, '没有可提交的数据')
    .max(
      PRODUCT_IMPORT_COMMIT_CHUNK,
      `单片最多提交 ${PRODUCT_IMPORT_COMMIT_CHUNK} 行，请拆分后分批提交`,
    ),
  options: ImportOptionsInputSchema,
});
export type ImportCommitRequest = z.infer<typeof ImportCommitRequestSchema>;

// ---------------- 常量 ----------------

export const IMPORT_ROW_COMMIT_STATUS = {
  IMPORTED: 'imported',
  FAILED: 'failed',
  SKIPPED: 'skipped',
} as const;

const importRowCommitStatusSchema = z.enum([
  IMPORT_ROW_COMMIT_STATUS.IMPORTED,
  IMPORT_ROW_COMMIT_STATUS.FAILED,
  IMPORT_ROW_COMMIT_STATUS.SKIPPED,
]);
export type ImportRowCommitStatus = z.infer<typeof importRowCommitStatusSchema>;

// ---------------- DTO（读） ----------------

const importRowCommitResultSchema = z.object({
  row: countField('行号'),
  status: importRowCommitStatusSchema,
  code: z.string().nullable(),
  productId: z.string().nullable(),
  issues: z.array(ImportIssueDtoSchema),
});
export type ImportRowCommitResult = z.infer<typeof importRowCommitResultSchema>;

const importCommitSummaryDtoSchema = z.object({
  total: countField('总数'),
  imported: countField('导入数'),
  failed: countField('失败数'),
  skipped: countField('跳过数'),
});

export const ImportCommitResultSchema = z.object({
  results: z.array(importRowCommitResultSchema),
  summary: importCommitSummaryDtoSchema,
});
export type ImportCommitResult = z.infer<typeof ImportCommitResultSchema>;
