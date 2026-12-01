import type { z } from 'zod';
import type { FieldError } from './errors.js';
import { UNKNOWN_FIELD_MESSAGE } from './zod-locale.js';

// 校验失败汇总（下沉单源）：zod issues → 协议化的 { message, details }；服务端 ZodValidationPipe 与前端 zod-error 的唯一共同实现——写两份必漂移，字段拼接/截断上限/尾注文案任一端改动另一端必跟丢；details 形状 = FieldError[]（与 zod issues 一一对应，前端映射进表单定位字段）。

// details 截断上限：数组入参校验失败会逐行报错（3000 行导入能产出 6000+ 条 issue、响应体 470KB），只回传前 N 条并用 message 说明「另有 N 处」；服务端响应体与前端 toast 共用同一上限。
export const VALIDATION_DETAILS_MAX = 20;

interface ValidationSummary {
  message: string;
  details: FieldError[];
}

export function validationSummary(error: z.ZodError): ValidationSummary {
  const all: FieldError[] = error.issues.flatMap((issue) => {
    if (issue.code === 'unrecognized_keys') {
      const prefix = issue.path.map((p) => String(p)).join('.');
      return issue.keys.map((key) => ({
        field: prefix ? `${prefix}.${key}` : key,
        message: `${UNKNOWN_FIELD_MESSAGE}：${key}`,
      }));
    }
    return [{ field: issue.path.map((p) => String(p)).join('.') || '(root)', message: issue.message }];
  });
  const details = all.slice(0, VALIDATION_DETAILS_MAX);
  const omitted = all.length - details.length;
  const head = details.map((d) => `${d.field}: ${d.message}`).join('；');
  return {
    message:
      (head || '参数校验失败') + (omitted > 0 ? `；另有 ${omitted} 处同类错误未列出` : ''),
    details,
  };
}
