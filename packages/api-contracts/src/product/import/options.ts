import { z } from 'zod';

export const IMPORT_DUPLICATE_POLICY = {
  ERROR: 'error',
  SKIP: 'skip',
} as const;

export const ImportDuplicatePolicySchema = z.enum([
  IMPORT_DUPLICATE_POLICY.ERROR,
  IMPORT_DUPLICATE_POLICY.SKIP,
]);
export type ImportDuplicatePolicy = z.infer<typeof ImportDuplicatePolicySchema>;

export const ImportOptionsInputSchema = z.strictObject({
  duplicatePolicy: ImportDuplicatePolicySchema.default(IMPORT_DUPLICATE_POLICY.ERROR),
});
export type ImportOptionsInput = z.infer<typeof ImportOptionsInputSchema>;
