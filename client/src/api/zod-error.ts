import type { z } from 'zod';
import { ERR, validationSummary, type FieldError } from '@butler/api-contracts';

/**
 * 前端 zod 校验失败 → VALIDATION_FAILED 三件套（2026-10-26）。
 *
 * 为什么不直接抛裸 ZodError：它不经过 axios 响应拦截器，全仓也没有捕获点，最终落进
 * main.ts 的 unhandledrejection，global-errors 只弹一句"页面出现异常，请重试"，
 * 真正原因（哪个字段、什么规则）只在 console 里。品牌页搜索框无 maxlength，
 * 输超 100 字就能复现"点了搜索弹一句莫名其妙的异常"。
 *
 * message/details 拼装下沉契约包 `validationSummary` 单源（截断上限、字段拼接、
 * 尾注文案与服务端 ZodValidationPipe 恒等——此前两端各写一份，铁律 94）。
 * 本文件只补前端语义：包一层业务码，抛 `RequestError` 后拦截器/全局兜底据此跳过。
 */
export interface ValidationFailure {
  code: typeof ERR.VALIDATION.FAILED;
  message: string;
  details: FieldError[];
}

export function validationFailure(error: z.ZodError): ValidationFailure {
  const { message, details } = validationSummary(error);
  return { code: ERR.VALIDATION.FAILED, message, details };
}
