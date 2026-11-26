import { z } from 'zod';

export const IMPORT_ISSUE_SEVERITY = {
  ERROR: 'error',
  WARNING: 'warning',
} as const;

export const ImportIssueSeveritySchema = z.enum([
  IMPORT_ISSUE_SEVERITY.ERROR,
  IMPORT_ISSUE_SEVERITY.WARNING,
]);
export type ImportIssueSeverity = z.infer<typeof ImportIssueSeveritySchema>;

export const ImportIssueDtoSchema = z.object({
  severity: ImportIssueSeveritySchema,
  column: z.string(),
  code: z.string(),
  message: z.string(),
});
export type ImportIssueDto = z.infer<typeof ImportIssueDtoSchema>;
