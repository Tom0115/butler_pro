import { ref } from 'vue';
import { useQueryClient } from '@tanstack/vue-query';
import { ERR } from '@butler/api-contracts';
import { productApi } from '@/api/product';
import { RequestError } from '@/api/client';
import { sleep } from '@/api/retry';
import { toastSuccess, toastWarning } from '@/api/toast';
import type {
  ImportCommitResult,
  ImportDuplicatePolicy,
  ImportRowCommitResult,
  ImportValidateResult,
} from '../import-types';
import {
  IMPORT_DUPLICATE_POLICY,
  IMPORT_ISSUE_SEVERITY,
  IMPORT_ROW_COMMIT_STATUS,
  IMPORT_ROW_STATUS,
  PRODUCT_IMPORT_COMMIT_CHUNK,
  PRODUCT_IMPORT_FILE_MAX_BYTES,
  PRODUCT_IMPORT_ROWS_MAX,
} from '../import-types';
import { parseWorkbook, toImportRows, type ParsedRow } from '../import-parse';

export type ImportStep = 'upload' | 'preview' | 'committing' | 'done';

function messageOf(err: unknown, fallback: string): string {
  if (err instanceof RequestError && err.message) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

export function useImportFlow() {
  const queryClient = useQueryClient();

  const step = ref<ImportStep>('upload');
  const fileName = ref('');
  const parsedRows = ref<ParsedRow[]>([]);
  const validateResult = ref<ImportValidateResult | null>(null);
  const duplicatePolicy = ref<ImportDuplicatePolicy>(IMPORT_DUPLICATE_POLICY.ERROR);
  const validating = ref(false);
  const parseError = ref('');
  const committing = ref(false);
  const commitResult = ref<ImportCommitResult | null>(null);
  const processed = ref(0);
  const total = ref(0);
  const progress = ref(0);
  const cancelRequested = ref(false);

  function reset() {
    step.value = 'upload';
    fileName.value = '';
    parsedRows.value = [];
    validateResult.value = null;
    duplicatePolicy.value = IMPORT_DUPLICATE_POLICY.ERROR;
    validating.value = false;
    parseError.value = '';
    committing.value = false;
    commitResult.value = null;
    processed.value = 0;
    total.value = 0;
    progress.value = 0;
    cancelRequested.value = false;
  }

  async function runValidate() {
    if (!parsedRows.value.length) return;
    validating.value = true;
    validateResult.value = null;
    parseError.value = '';
    try {
      validateResult.value = await productApi.productImportValidate({
        rows: toImportRows(parsedRows.value),
        options: { duplicatePolicy: duplicatePolicy.value },
      });
      step.value = 'preview';
    } catch (err) {
      parseError.value = messageOf(err, '预检失败，请稍后重试');
    } finally {
      validating.value = false;
    }
  }

  async function selectFile(file: File) {
    reset();
    if (file.size > PRODUCT_IMPORT_FILE_MAX_BYTES) {
      toastWarning(`文件过大，单个文件不能超过 ${Math.floor(PRODUCT_IMPORT_FILE_MAX_BYTES / 1024 / 1024)}MB`);
      return;
    }
    fileName.value = file.name;
    try {
      const parsed = await parseWorkbook(file);
      if (!parsed.length) {
        toastWarning('未解析到数据行（第一行须为表头，请使用导入模板填写）');
        return;
      }
      if (parsed.length > PRODUCT_IMPORT_ROWS_MAX) {
        toastWarning(`单次最多导入 ${PRODUCT_IMPORT_ROWS_MAX} 行，当前 ${parsed.length} 行，请拆分文件`);
        return;
      }
      parsedRows.value = parsed;
      await runValidate();
    } catch {
      parseError.value = '文件解析失败，请使用导入模板填写';
    }
  }

  async function setPolicy(policy: ImportDuplicatePolicy) {
    if (duplicatePolicy.value === policy) return;
    duplicatePolicy.value = policy;
    await runValidate();
  }

  function errorRows(): Set<number> {
    const set = new Set<number>();
    for (const row of validateResult.value?.rows ?? []) {
      if (row.status === IMPORT_ROW_STATUS.ERROR) set.add(row.row);
    }
    return set;
  }

  function commitCandidates(): ParsedRow[] {
    const blocked = errorRows();
    return parsedRows.value.filter((r) => !blocked.has(r.__row));
  }

  async function commit(): Promise<void> {
    if (committing.value) return;
    const candidates = commitCandidates();
    if (!candidates.length) {
      toastWarning('没有可提交的行（全部存在错误，请先修正）');
      return;
    }
    committing.value = true;
    cancelRequested.value = false;
    commitResult.value = null;
    step.value = 'committing';
    total.value = candidates.length;
    processed.value = 0;
    progress.value = 0;

    const chunks: ParsedRow[][] = [];
    for (let i = 0; i < candidates.length; i += PRODUCT_IMPORT_COMMIT_CHUNK) {
      chunks.push(candidates.slice(i, i + PRODUCT_IMPORT_COMMIT_CHUNK));
    }

    const collected: ImportRowCommitResult[] = [];

    for (let i = 0; i < chunks.length; i += 1) {
      if (cancelRequested.value) break;
      const chunk = chunks[i];
      try {
        const result = await withRetry(() =>
          productApi.productImportCommit({
            rows: toImportRows(chunk),
            options: { duplicatePolicy: duplicatePolicy.value },
          }),
        );
        collected.push(...result.results);
      } catch (err) {
        const message = messageOf(err, '该批提交失败，请稍后重试');
        for (const r of chunk) {
          collected.push({
            row: r.__row,
            status: IMPORT_ROW_COMMIT_STATUS.FAILED,
            code: null,
            productId: null,
            issues: [{ severity: IMPORT_ISSUE_SEVERITY.ERROR, column: '', code: ERR.PRODUCT.IMPORT_SYSTEM_ERROR, message }],
          });
        }
      }
      processed.value = Math.min(total.value, (i + 1) * PRODUCT_IMPORT_COMMIT_CHUNK);
      progress.value = Math.round((processed.value / total.value) * 100);
    }

    const results = collected.sort((a, b) => a.row - b.row);
    const imported = results.filter((r) => r.status === IMPORT_ROW_COMMIT_STATUS.IMPORTED).length;
    const failed = results.filter((r) => r.status === IMPORT_ROW_COMMIT_STATUS.FAILED).length;
    const skipped = results.filter((r) => r.status === IMPORT_ROW_COMMIT_STATUS.SKIPPED).length;
    commitResult.value = {
      results,
      summary: { total: results.length, imported, failed, skipped },
    };
    committing.value = false;
    step.value = 'done';

    if (cancelRequested.value) {
      toastWarning(`已取消提交：已处理 ${results.length} / ${total.value} 行`);
    } else {
      toastSuccess(`导入完成：成功 ${imported} 行，失败 ${failed} 行，跳过 ${skipped} 行`);
    }
    void queryClient.invalidateQueries({ queryKey: ['product'] });
    void queryClient.invalidateQueries({ queryKey: ['inventory'] });
    void queryClient.invalidateQueries({ queryKey: ['dictionaries', 'brand'] });
    void queryClient.invalidateQueries({ queryKey: ['dictionaries', 'category'] });
  }

  function cancelCommit() {
    cancelRequested.value = true;
  }

  return {
    step,
    fileName,
    parsedRows,
    validateResult,
    duplicatePolicy,
    validating,
    parseError,
    committing,
    commitResult,
    processed,
    total,
    progress,
    cancelRequested,
    selectFile,
    setPolicy,
    runValidate,
    commit,
    cancelCommit,
    reset,
  };
}

async function withRetry<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i += 1) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const retryable = err instanceof RequestError && err.code === ERR.SYSTEM.ERROR;
      if (!retryable || i === attempts - 1) break;
      await sleep(400 * (i + 1));
    }
  }
  throw lastErr;
}
