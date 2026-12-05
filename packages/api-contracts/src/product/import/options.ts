import { z } from 'zod';

// ---------------- 常量 ----------------

export const IMPORT_DUPLICATE_POLICY = {
  ERROR: 'error',
  SKIP: 'skip',
} as const;

const importDuplicatePolicySchema = z.enum([
  IMPORT_DUPLICATE_POLICY.ERROR,
  IMPORT_DUPLICATE_POLICY.SKIP,
]);
export type ImportDuplicatePolicy = z.infer<typeof importDuplicatePolicySchema>;

// ---------------- 请求 ----------------

export const ImportOptionsInputSchema = z.strictObject({
  duplicatePolicy: importDuplicatePolicySchema.default(IMPORT_DUPLICATE_POLICY.ERROR),
});
export type ImportOptionsInput = z.infer<typeof ImportOptionsInputSchema>;
