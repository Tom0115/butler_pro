import { z } from 'zod';

// 导入选项：重复商品默认报错（不做 upsert），可选 skip 跳过。

export const ImportDuplicatePolicySchema = z.enum(['error', 'skip']);
export type ImportDuplicatePolicy = z.infer<typeof ImportDuplicatePolicySchema>;

export const ImportOptionsSchema = z.object({
  duplicatePolicy: ImportDuplicatePolicySchema.default('error'),
});
export type ImportOptions = z.infer<typeof ImportOptionsSchema>;
