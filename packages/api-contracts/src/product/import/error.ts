import { z } from 'zod';

// 行级问题（预检与提交共用）：severity 区分阻断/提示，column 供前端回写 Excel 列，code 走业务错误码，message 可直接展示。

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

export const ImportIssueListDtoSchema = z.array(ImportIssueDtoSchema);
