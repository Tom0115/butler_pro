import { z } from 'zod';

// 导入选项：重复商品默认报错（不做 upsert），可选 skip 跳过。

export const IMPORT_DUPLICATE_POLICY = {
  ERROR: 'error',
  SKIP: 'skip',
} as const;

export const ImportDuplicatePolicySchema = z.enum([
  IMPORT_DUPLICATE_POLICY.ERROR,
  IMPORT_DUPLICATE_POLICY.SKIP,
]);
export type ImportDuplicatePolicy = z.infer<typeof ImportDuplicatePolicySchema>;

export const ImportOptionsInputSchema = z.object({
  duplicatePolicy: ImportDuplicatePolicySchema.default(IMPORT_DUPLICATE_POLICY.ERROR),
});
export type ImportOptionsInput = z.infer<typeof ImportOptionsInputSchema>;
