import { z } from 'zod';
import { countField, idField } from './number-field.js';

export const BatchDeleteResultSchema = z.object({
  deleted: countField('删除行数'),
  skipped: z.array(
    z.object({
      id: idField(),
      name: z.string(),
      reason: z.string(),
    }),
  ),
});

export type BatchDeleteResult = z.infer<typeof BatchDeleteResultSchema>;

export const BATCH_SKIP_REASON = {
  ALREADY: 'already',
  MISSING: 'missing',
} as const;

export type BatchSkipReason = (typeof BATCH_SKIP_REASON)[keyof typeof BATCH_SKIP_REASON];

export const BatchStatusResultSchema = z.object({
  updated: countField('更新行数'),
  skipped: z.array(
    z.object({
      id: idField(),
      reason: z.enum([BATCH_SKIP_REASON.ALREADY, BATCH_SKIP_REASON.MISSING]),
    }),
  ),
});

export type BatchStatusResult = z.infer<typeof BatchStatusResultSchema>;
