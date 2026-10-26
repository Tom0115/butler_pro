import type { z } from 'zod';
import { ERR, type FieldError } from '@butler/api-contracts';

/**
 * 前端 zod 校验失败 → VALIDATION_FAILED 三件套（2026-10-26）。
 *
 * 为什么不直接抛裸 ZodError：它不经过 axios 响应拦截器，全仓也没有捕获点，最终落进
 * main.ts 的 unhandledrejection，global-errors 只弹一句"页面出现异常，请重试"，
 * 真正原因（哪个字段、什么规则）只在 console 里。品牌页搜索框无 maxlength，
 * 输超 100 字就能复现"点了搜索弹一句莫名其妙的异常"。
 *
 * 形状刻意与服务端 `ZodValidationPipe` 对齐——details 是 `{ field, message }[]`、
 * 最多 20 条、尾部说明"另有 N 处"，这样字段级消费方（开单格子标红、商品防重弹窗）
 * 不必关心这条错误是前端先行校验出来的还是服务端返回的。
 */
export interface ValidationFailure {
  code: typeof ERR.VALIDATION.FAILED;
  message: string;
  details: FieldError[];
}

/** 与服务端 MAX_DETAILS 同值：超过就折叠成计数，避免把首条错误埋在噪音里 */
const MAX_DETAILS = 20;

export function validationFailure(error: z.ZodError): ValidationFailure {
  const all: FieldError[] = error.issues.map((issue) => ({
    field: issue.path.join('.') || '(root)',
    message: issue.message,
  }));
  const details = all.slice(0, MAX_DETAILS);
  const omitted = all.length - details.length;
  const head = details.map((d) => `${d.field}: ${d.message}`).join('；');
  return {
    code: ERR.VALIDATION.FAILED,
    message:
      (head || '参数校验失败') + (omitted > 0 ? `；另有 ${omitted} 处同类错误未列出` : ''),
    details,
  };
}
