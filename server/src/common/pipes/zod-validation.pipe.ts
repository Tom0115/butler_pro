import type { ArgumentMetadata, PipeTransform } from '@nestjs/common';
import type { z } from 'zod';
import { ERR } from '@butler/api-contracts';
import { BizException } from '../exceptions/biz.exception.js';

/**
 * zod 校验管道：schema 即 DTO 类型与校验规则的唯一事实源（backend.md 后端约定）。
 * 校验失败抛 BizException（HTTP 200 + VALIDATION_FAILED + 字段级 details）。
 */
export class ZodValidationPipe<T extends z.ZodType> implements PipeTransform {
  constructor(private readonly schema: T) {}

  transform(value: unknown, _metadata: ArgumentMetadata): z.infer<T> {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      const details = result.error.issues.map((issue) => ({
        field: issue.path.join('.') || '(root)',
        message: issue.message,
      }));
      throw new BizException(
        ERR.VALIDATION.FAILED,
        details.map((d) => `${d.field}: ${d.message}`).join('；') ||
          '参数校验失败',
        details,
      );
    }
    return result.data;
  }
}
