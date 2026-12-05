import { z } from 'zod';

// ---------------- 常量 ----------------

export const IMPORT_ISSUE_SEVERITY = {
  ERROR: 'error',
  WARNING: 'warning',
} as const;

const importIssueSeveritySchema = z.enum([
  IMPORT_ISSUE_SEVERITY.ERROR,
  IMPORT_ISSUE_SEVERITY.WARNING,
]);
export type ImportIssueSeverity = z.infer<typeof importIssueSeveritySchema>;

// ---------------- DTO（读） ----------------

export const ImportIssueDtoSchema = z.object({
  severity: importIssueSeveritySchema,
  column: z.string(),
  code: z.string(),
  message: z.string(),
});
export type ImportIssueDto = z.infer<typeof ImportIssueDtoSchema>;
