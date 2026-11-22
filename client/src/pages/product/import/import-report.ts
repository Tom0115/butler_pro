import type { ImportCommitResult, ImportRowCommitResult } from './import-types';
import { IMPORT_ROW_COMMIT_STATUS } from './import-types';

const FORMULA_PREFIX = /^[=+\-@]/;

function safeCell(value: string | null | undefined): string {
  const text = value == null ? '' : String(value);
  return FORMULA_PREFIX.test(text) ? `'${text}` : text;
}

function rowLabel(row: ImportRowCommitResult): string {
  if (row.status === IMPORT_ROW_COMMIT_STATUS.IMPORTED) return '成功';
  if (row.status === IMPORT_ROW_COMMIT_STATUS.SKIPPED) return '跳过';
  return '失败';
}

export async function downloadErrorReport(
  result: ImportCommitResult,
  sourceFileName: string,
): Promise<void> {
  const XLSX = await import('xlsx');
  const header = ['行号', '状态', '编码', '商品ID', '问题列', '问题原因'];
  const body: Array<Array<string>> = [];
  for (const row of result.results) {
    if (row.status === IMPORT_ROW_COMMIT_STATUS.IMPORTED) continue;
    if (row.issues.length === 0) {
      body.push([String(row.row), rowLabel(row), safeCell(row.code), safeCell(row.productId), '', '']);
      continue;
    }
    for (const issue of row.issues) {
      body.push([
        String(row.row),
        rowLabel(row),
        safeCell(row.code),
        safeCell(row.productId),
        safeCell(issue.column),
        safeCell(issue.message),
      ]);
    }
  }
  const ws = XLSX.utils.aoa_to_sheet([header, ...body]);
  ws['!cols'] = [{ wch: 8 }, { wch: 8 }, { wch: 16 }, { wch: 20 }, { wch: 12 }, { wch: 60 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '导入问题');
  const base = sourceFileName.replace(/\.(xlsx|xls)$/i, '');
  XLSX.writeFile(wb, `${base}_导入问题_${new Date().toISOString().slice(0, 10)}.xlsx`);
}
