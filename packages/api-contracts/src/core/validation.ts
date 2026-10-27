import type { z } from 'zod';
import type { FieldError } from './errors.js';

// ---------------------------------------------------------------------------
// 校验失败汇总（2026-10-26 下沉单源）：zod issues → 协议化的 { message, details }。
// 服务端 ZodValidationPipe 与前端 zod-error 的唯一共同实现——此前两端各写一份同构
// 逻辑（铁律 94：写两份必漂移），字段拼接、截断上限、尾注文案任何一端改动另一端
// 必跟丢，字段级消费方（开单格子标红、商品防重弹窗）就要区分错误来源。
// details 形状 = FieldError[]（api.md：与 zod issues 一一对应，前端映射进表单定位字段）。
// ---------------------------------------------------------------------------

// details 截断上限：数组入参校验失败会逐行报错（3000 行的导入能产出 6000+ 条
// issue、响应体 470KB），只回传前 N 条并用 message 说明「另有 N 处」，
// 首批错误仍可定位。服务端响应体与前端 toast 共用同一上限。
export const VALIDATION_DETAILS_MAX = 20;

export interface ValidationSummary {
  message: string;
  details: FieldError[];
}

export function validationSummary(
  error: z.ZodError,
  max: number = VALIDATION_DETAILS_MAX,
): ValidationSummary {
  const all: FieldError[] = error.issues.map((issue) => ({
    field: issue.path.join('.') || '(root)',
    message: issue.message,
  }));
  const details = all.slice(0, max);
  const omitted = all.length - details.length;
  const head = details.map((d) => `${d.field}: ${d.message}`).join('；');
  return {
    message:
      (head || '参数校验失败') + (omitted > 0 ? `；另有 ${omitted} 处同类错误未列出` : ''),
    details,
  };
}
