import type { ArgumentMetadata, PipeTransform } from '@nestjs/common';
import type { z } from 'zod';
import { ERR, validationSummary } from '@butler/api-contracts';
import { BizException } from '../exceptions/biz.exception.js';

/**
 * zod 校验管道：schema 即 DTO 类型与校验规则的唯一事实源（backend.md 后端约定）。
 * 校验失败抛 BizException（HTTP 200 + VALIDATION_FAILED + 字段级 details）。
 *
 * message/details 拼装的唯一实现在契约包 `validationSummary`（2026-10-26 下沉）：
 * 前端 zod-error 与本管道消费同一函数，两端输出恒等，字段级消费方不必区分来源。
 */
export class ZodValidationPipe<T extends z.ZodType> implements PipeTransform {
  constructor(private readonly schema: T) {}

  transform(value: unknown, _metadata: ArgumentMetadata): z.infer<T> {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      const summary = validationSummary(result.error);
      throw new BizException(ERR.VALIDATION.FAILED, summary.message, summary.details);
    }
    return result.data;
  }
}
